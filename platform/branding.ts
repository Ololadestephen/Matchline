import { maxStroops } from '../reconciliation/amount.ts';
import { calculateAdjustments, intervals, logoEdge, logoLimit } from './public/branding.js';
import { Problem, requireValue } from './errors.ts';

export const billingAddress = (value: unknown) => text(value, 'billing address', 300, true);

function text(value: unknown, label: string, limit: number, multiline = false) {
  if (value === undefined) return '';
  const controls = multiline ? /[\u0000-\u0009\u000b-\u001f\u007f]/ : /[\u0000-\u001f\u007f]/;
  requireValue(typeof value === 'string', `Invalid ${label}.`);
  const normalized = multiline ? value.replaceAll('\r\n', '\n') : value;
  requireValue(!controls.test(normalized) && normalized.length <= limit,
    `Enter a valid ${label} (up to ${limit} characters).`);
  return normalized.trim();
}

// Locate the dimensions of a browser-encoded baseline/progressive JPEG without
// decoding any pixels. The browser sends a single small, resampled frame.
function jpegSize(bytes: Buffer) {
  if (bytes.length < 12 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) return [];
  for (let offset = 2; offset + 9 < bytes.length && bytes[offset] === 0xff;) {
    const marker = bytes[offset + 1];
    const size = bytes.readUInt16BE(offset + 2);
    if (size < 2 || offset + 2 + size > bytes.length) break;
    if ((marker === 0xc0 || marker === 0xc2) && size >= 8) {
      return [bytes.readUInt16BE(offset + 7), bytes.readUInt16BE(offset + 5)];
    }
    offset += 2 + size;
  }
  return [];
}

function logoData(value: unknown) {
  if (value === undefined || value === '') return '';
  const message = 'Use a small PNG or JPEG logo.';
  requireValue(typeof value === 'string' && value.length <= logoLimit, message);
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  requireValue(match, message);
  const bytes = Buffer.from(match[2], 'base64');
  requireValue(bytes.toString('base64') === match[2], message);
  let dimensions;
  if (match[1] === 'png') {
    requireValue(bytes.length > 45 && bytes.subarray(0, 16).toString('hex') === '89504e470d0a1a0a0000000d49484452' &&
      bytes.subarray(-12).toString('hex') === '0000000049454e44ae426082', message);
    dimensions = [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  } else {
    dimensions = jpegSize(bytes);
  }
  requireValue(dimensions.length === 2 && dimensions.every(size => size > 0 && size <= logoEdge), message);
  return value;
}

export function validateProfile(input: Record<string, unknown>) {
  const name = text(input.name, 'business name', 80);
  requireValue(name, 'Enter your business name.');
  const prefix = text(input.prefix, 'prefix', 10) || 'INV';
  requireValue(/^[a-zA-Z0-9]{1,10}$/.test(prefix), 'Use up to 10 letters or digits for the invoice prefix.');
  const email = text(input.email, 'public email', 160);
  requireValue(!email || /^[^\s@<>]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(email), 'Invalid public email address.');
  return {
    name, prefix: prefix.toUpperCase(), email, country: text(input.country, 'country', 80),
    address: text(input.address, 'business address', 300, true),
    terms: text(input.terms, 'payment terms', 300, true), logo: logoData(input.logo),
  };
}

export function validateExtras(input: unknown, subtotal: bigint) {
  if (input === undefined) input = {};
  requireValue(input && typeof input === 'object' && !Array.isArray(input), 'Invalid invoice details.');
  const fields = input as Record<string, unknown>;
  const interval = text(fields.interval, 'repeat interval', 12);
  requireValue(intervals.includes(interval), 'Choose a valid repeat interval.');
  requireValue(subtotal > 0n && subtotal <= maxStroops, 'Invoice subtotal is outside the supported range.');
  const discount = text(fields.discount, 'discount', 11);
  const tax = text(fields.tax, 'tax', 11);
  let result;
  try {
    result = calculateAdjustments(subtotal, discount, tax);
  } catch (error) {
    throw new Problem(400, error instanceof Error ? error.message : 'Invalid discount or tax.');
  }
  const { total, amounts } = result;
  requireValue(total > 0n && total <= maxStroops, 'Invoice total must be positive and within the supported range.');
  const extras = {
    billingAddress: billingAddress(fields.billingAddress),
    terms: text(fields.terms, 'payment terms', 300, true), interval, ...amounts,
  };
  return { extras, total };
}
