import { BadGatewayException, BadRequestException } from '@nestjs/common';
import type { CourierCollection } from '@nusa-erp/core-manifest';

export interface CourierPlace {
  name: string;
  phone: string;
  email?: string | null;
  address: string;
  postalCode: string;
}

export interface CourierParcel {
  name: string;
  /** Rupiah */
  value: number;
  grams: number;
  /** Centimetres, when the parcel has a known box */
  size?: { length: number; width: number; height: number };
}

export interface CourierRequest {
  from: CourierPlace;
  to: CourierPlace;
  parcels: CourierParcel[];
  /** Rupiah to insure; 0 = not insured */
  insured: number;
  collection: CourierCollection;
}

export interface CourierRate {
  /** "jne/reg": the courier and its service */
  service: string;
  name: string;
  duration: string | null;
  price: number;
}

export interface CourierBooking {
  externalId: string;
  /** The service that was booked, when the provider says */
  service: string | null;
  /** One of SHIPMENT_STATUS */
  status: string;
  waybill: string | null;
  routingCode: string | null;
  link: string | null;
  driverName: string | null;
  driverPhone: string | null;
  price: number | null;
  history: Array<{ status: string; note: string | null; at: string | null }>;
}

/** A company that books couriers for us (Odoo: the send_shipping family of a delivery.carrier) */
export interface CourierProvider {
  isTestKey(key: string): boolean;
  /** Refuses a key the provider does not know */
  checkKey(key: string): Promise<void>;
  rates(key: string, request: CourierRequest, couriers: string[]): Promise<CourierRate[]>;
  /** `reference` is ours and unique: sending the same one again returns the booking that was made with it, never a second one */
  book(key: string, request: CourierRequest, service: string, reference: string, note: string): Promise<CourierBooking>;
  track(key: string, externalId: string): Promise<CourierBooking>;
  cancel(key: string, externalId: string, code: string, reason: string): Promise<void>;
  /** The label of the provider as a PDF; null when the account cannot make one */
  label(key: string, externalId: string): Promise<Buffer | null>;
}

/** The provider said no: nothing was done */
export class CourierRefusedError extends BadRequestException {
  constructor(message: string, readonly code: number | null = null, readonly details: Record<string, unknown> = {}) {
    super(message);
  }
}
/** The account was refused before the request was looked at: it says nothing about an earlier try */
export class CourierKeyError extends CourierRefusedError {}
/** No usable answer: what was asked may have been done all the same */
export class CourierUnreachableError extends BadGatewayException {}
