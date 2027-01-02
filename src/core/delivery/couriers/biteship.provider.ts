import { type CourierBooking, type CourierProvider, type CourierRate, type CourierRequest, CourierKeyError, CourierRefusedError, CourierUnreachableError } from './courier-provider';

const TIMEOUT_MS = 15_000;
const LABEL_MAX_BYTES = 10_000_000;
const ALREADY_BOOKED = 40002060;
/** The override is for the mock of the tests */
const base = () => process.env.BITESHIP_BASE_URL || 'https://api.biteship.com';

const text = (v: unknown, max: number): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const amount = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);
const webLink = (v: unknown): string | null => (/^https?:\/\/\S+$/i.test(String(v ?? '')) ? text(v, 1000) : null);
const statusOf = (v: unknown): string => (text(v, 30) ?? 'confirmed').toUpperCase().replace(/[^A-Z]+/g, '_');

/** https://biteship.com/docs: one account for most couriers in Indonesia */
export class BiteshipProvider implements CourierProvider {
  isTestKey(key: string): boolean {
    return key.startsWith('biteship_test.');
  }

  async checkKey(key: string): Promise<void> {
    await this.call(key, 'GET', '/v1/couriers');
  }

  async rates(key: string, request: CourierRequest, couriers: string[]): Promise<CourierRate[]> {
    const data = await this.call(key, 'POST', '/v1/rates/couriers', {
      origin_postal_code: Number(request.from.postalCode),
      destination_postal_code: Number(request.to.postalCode),
      couriers: couriers.join(','),
      ...(request.insured > 0 ? { courier_insurance: request.insured } : {}),
      items: items(request),
    });
    const pricing: Array<Record<string, unknown>> = Array.isArray(data.pricing) ? data.pricing : [];
    return pricing.flatMap((p) => {
      const company = text(p.courier_code, 29) ?? text(p.company, 29);
      const type = text(p.courier_service_code, 30) ?? text(p.type, 30);
      const price = amount(p.price);
      const collects = Array.isArray(p.available_collection_method) ? p.available_collection_method : null;
      if (!company || !type || price === null || (collects?.length && !collects.includes(request.collection))) return [];
      return [{ service: `${company}/${type}`, name: [text(p.courier_name, 60), text(p.courier_service_name, 59)].filter(Boolean).join(' ') || `${company} ${type}`, duration: text(p.duration, 60), price }];
    });
  }

  async book(key: string, request: CourierRequest, service: string, reference: string, note: string): Promise<CourierBooking> {
    const [company, type] = service.split('/');
    try {
      return toBooking(
        await this.call(key, 'POST', '/v1/orders', {
          reference_id: reference,
          shipper_contact_name: request.from.name,
          shipper_contact_phone: request.from.phone,
          ...place('origin', request.from),
          origin_collection_method: request.collection,
          ...place('destination', request.to),
          ...(request.to.email ? { destination_contact_email: request.to.email } : {}),
          courier_company: company,
          courier_type: type,
          ...(request.insured > 0 ? { courier_insurance: request.insured } : {}),
          delivery_type: 'now',
          order_note: note,
          items: items(request),
        }),
      );
    } catch (err) {
      const made = err instanceof CourierRefusedError && err.code === ALREADY_BOOKED ? text(err.details.order_id, 60) : null;
      if (!made) throw err;
      return this.track(key, made);
    }
  }

  async track(key: string, externalId: string): Promise<CourierBooking> {
    return toBooking(await this.call(key, 'GET', `/v1/orders/${encodeURIComponent(externalId)}`));
  }

  async cancel(key: string, externalId: string, code: string, reason: string): Promise<void> {
    await this.call(key, 'POST', `/v1/orders/${encodeURIComponent(externalId)}/cancel`, { cancellation_reason_code: code, ...(code === 'others' ? { cancellation_reason: reason } : {}) });
  }

  async label(key: string, externalId: string): Promise<Buffer | null> {
    let link: string | null;
    try {
      link = webLink((await this.call(key, 'GET', `/v1/orders/${encodeURIComponent(externalId)}/shipping_labels?paper_size=10x15cm`)).file_url);
    } catch (err) {
      // Only the larger plans have labels
      if (err instanceof CourierRefusedError) return null;
      throw err;
    }
    if (!link || (!link.startsWith('https://') && new URL(link).origin !== new URL(base()).origin)) return null;
    try {
      const res = await fetch(link, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok || Number(res.headers.get('content-length') ?? 0) > LABEL_MAX_BYTES) return null;
      const file = Buffer.from(await res.arrayBuffer());
      return file.subarray(0, 5).toString('latin1') === '%PDF-' ? file : null;
    } catch {
      return null;
    }
  }

  private async call(key: string, method: string, path: string, body?: unknown): Promise<Record<string, any>> {
    let res: Response;
    let data: Record<string, any> | null;
    try {
      res = await fetch(`${base()}${path}`, { method, headers: { Authorization: key, 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
      data = await res.json().catch(() => null);
    } catch {
      throw new CourierUnreachableError('Biteship does not answer. Try again in a moment');
    }
    if (res.status >= 500 || res.status === 429 || (res.ok && !data)) throw new CourierUnreachableError('Biteship has a problem. Try again in a moment');
    if (res.status === 401 || res.status === 403) throw new CourierKeyError('Biteship does not accept the API key of this delivery method');
    if (!res.ok || data?.success === false) throw new CourierRefusedError(`Biteship: ${text(data?.error, 300) ?? `the request was refused (${res.status})`}`, Number(data?.code) || null, (data?.details as Record<string, unknown>) ?? {});
    return data!;
  }
}

const place = (side: 'origin' | 'destination', p: CourierRequest['from']) => ({
  [`${side}_contact_name`]: p.name,
  [`${side}_contact_phone`]: p.phone,
  [`${side}_address`]: p.address,
  [`${side}_postal_code`]: Number(p.postalCode),
});

const items = (request: CourierRequest) => request.parcels.map((p) => ({ name: p.name, value: p.value, quantity: 1, weight: p.grams, ...(p.size ?? {}) }));

function toBooking(o: Record<string, any>): CourierBooking {
  const courier = (o.courier ?? {}) as Record<string, any>;
  const externalId = text(o.id, 60);
  if (!externalId) throw new CourierUnreachableError('Biteship gave an answer without an order number');
  return {
    externalId,
    service: courier.company && courier.type ? `${courier.company}/${courier.type}`.slice(0, 60) : null,
    status: statusOf(o.status),
    waybill: text(courier.waybill_id, 120),
    routingCode: text(courier.routing_code, 60),
    link: webLink(courier.link),
    driverName: text(courier.driver_name, 120),
    driverPhone: text(courier.driver_phone, 40),
    price: amount(o.price),
    history: (Array.isArray(courier.history) ? courier.history : []).slice(-50).map((h: Record<string, unknown>) => ({ status: statusOf(h.status), note: text(h.note, 300), at: text(h.updated_at, 40) })),
  };
}
