// A stand-in for https://api.biteship.com, built from its public documentation. The API under test needs BITESHIP_BASE_URL=http://127.0.0.1:4599
import { createServer } from 'node:http';

export const LIVE_KEY = 'biteship_live.good';
export const TEST_KEY = 'biteship_test.good';
const SERVICES = [
  { company: 'jne', type: 'reg', courier_name: 'JNE', courier_service_name: 'Reguler', duration: '2 - 3 days', perKg: 10000 },
  { company: 'jne', type: 'yes', courier_name: 'JNE', courier_service_name: 'Yakin Esok Sampai', duration: '1 days', perKg: 20000 },
  { company: 'sicepat', type: 'reg', courier_name: 'SiCepat', courier_service_name: 'Reguler', duration: '1 - 2 days', perKg: 9000 },
];

export async function startBiteship(port = 4599) {
  const orders = new Map();
  /** Set by a test: 'lose-answer' books but hangs up, 'down' answers 503, 'locked' refuses the key, 'no-label' is a plan without labels */
  const state = { mode: null, requests: [], orders, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
  const fee = (body, service) => service.perKg * Math.ceil(body.items.reduce((sum, i) => sum + i.weight * i.quantity, 0) / 1000) + Math.round((body.courier_insurance ?? 0) * 0.002);
  const server = createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    state.requests.push({ method: req.method, path: url.pathname, body });
    const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
    const fail = (status, code, error, details) => send(status, { success: false, error, code, details });
    if (url.pathname === '/label.pdf') { res.writeHead(200, { 'Content-Type': 'application/pdf' }); return res.end('%PDF-1.4 official label'); }
    if (state.mode === 'locked' || ![LIVE_KEY, TEST_KEY].includes(req.headers.authorization)) return fail(401, 40101001, 'Authorization failed');
    if (state.mode === 'down') return send(503, { error: 'busy' });

    if (url.pathname === '/v1/couriers') return send(200, { success: true, couriers: [] });
    if (url.pathname === '/v1/rates/couriers') {
      if (body.destination_postal_code === 99999) return fail(400, 40001010, 'Destination postal code is not found');
      const couriers = body.couriers.split(',');
      return send(200, { success: true, pricing: SERVICES.filter((s) => couriers.includes(s.company)).map(({ perKg, ...s }) => ({ ...s, courier_code: s.company, courier_service_code: s.type, available_collection_method: ['pickup', 'drop_off'], price: fee(body, { perKg }) })) });
    }
    if (url.pathname === '/v1/orders' && req.method === 'POST') {
      const used = [...orders.values()].find((o) => o.reference_id === body.reference_id);
      if (used) return fail(400, 40002060, 'Reference id has already been used before. Please input other reference id', { order_id: used.id, waybill_id: used.courier.waybill_id, reference_id: used.reference_id });
      const service = SERVICES.find((s) => s.company === body.courier_company && s.type === body.courier_type);
      if (!service) return fail(400, 40002010, 'Courier service is not available');
      const id = `ord${String(orders.size + 1).padStart(4, '0')}${Date.now().toString(36)}`;
      orders.set(id, { id, reference_id: body.reference_id, status: 'confirmed', price: fee(body, service), courier: { company: service.company, type: service.type, waybill_id: `WYB-${id}`, routing_code: 'CGK-01', link: `https://track.example.test/${id}`, driver_name: null, driver_phone: null, history: [{ service_type: 'reg', status: 'confirmed', note: 'Order confirmed', updated_at: '2027-01-02T10:00:00+07:00' }] } });
      if (state.mode === 'lose-answer') { state.mode = null; return req.socket.destroy(); }
      return send(200, { success: true, ...orders.get(id) });
    }
    const [, id, action] = url.pathname.match(/^\/v1\/orders\/([^/]+)(?:\/(\w+))?$/) ?? [];
    const order = orders.get(id);
    if (!order) return fail(404, 40400000, 'Order not found');
    if (action === 'cancel') {
      if (!['confirmed', 'scheduled', 'allocated', 'picking_up'].includes(order.status)) return fail(400, 40002030, 'The order can not be cancelled');
      order.status = 'cancelled';
      return send(200, { success: true, id, status: 'cancelled' });
    }
    if (action === 'shipping_labels') return state.mode === 'no-label' ? fail(422, 42200002, 'Your plan has no shipping labels') : send(200, { success: true, file_url: `http://127.0.0.1:${port}/label.pdf` });
    return send(200, { success: true, ...order });
  });
  state.news = (id, status, note, extra = {}) => {
    const o = orders.get(id);
    Object.assign(o, { status, ...(extra.price === undefined ? {} : { price: extra.price }) });
    o.courier.history.push({ status, note, updated_at: new Date().toISOString() });
  };
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return state;
}
