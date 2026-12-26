import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { parseAmount } from '../reconciliation/amount.ts';
import { totals, type AssetCode } from '../reconciliation/domain.ts';
import { assets } from './public/assets.js';
import { billingAddress, validateExtras, validateProfile } from './branding.ts';
import { Problem, requireValue } from './errors.ts';

export { Problem, requireValue };
export type { AssetCode };

export type Input = Record<string, unknown>;
export function assetCode(value: unknown = 'XLM'): AssetCode {
  requireValue(value === 'XLM' || value === 'USDC', 'Select XLM or USDC on Stellar testnet.');
  return value;
}
export type Merchant = {
  asset: AssetCode;
  id: string; name: string; login: string; receiver: string | null; owner: string | null;
  ledger: number | null; hash: string | null; checked: string | null; stale: number; revision: number;
};
export type Client = { id: string; name: string; email: string; billingAddress: string };
export type Bill = {
  asset: AssetCode;
  profile: string; extras: string;
  key: string; number: number; client: string; customer: string; dueDate: string; note: string;
  items: string; dueStroops: string; receivedStroops: string; created: string; issued: string | null;
  token: string | null; id: string | null; destination: string | null; afterLedger: number | null;
};
export const draftVersion = (bill: Bill) => digest(JSON.stringify(bill));
type Item = { description: string; quantity: number; price: string };

const token = (bytes = 24) => randomBytes(bytes).toString('hex');
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const lifetime = 60 * 60 * 12;

function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
      (err, result) => err ? reject(err) : resolve(result));
  });
}

function field(value: unknown, name: string, length: number, optional = false) {
  requireValue(typeof value === 'string' && (optional || value.trim()) && value.trim().length <= length &&
    !/[\u0000-\u001f\u007f]/.test(value), `Enter a valid ${name} (up to ${length} characters).`);
  return value.trim();
}

function invoiceInput(input: Input) {
  const asset = assetCode(input.asset);
  const dueDate = field(input.dueDate, 'due date', 10);
  const date = new Date(`${dueDate}T00:00:00Z`);
  requireValue(Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === dueDate, 'Invalid due date.');
  const note = field(input.note ?? '', 'note', 300, true);
  requireValue(Array.isArray(input.items) && input.items.length && input.items.length <= 30, 'Add 1 to 30 items.');
  let total = 0n;
  const items: Item[] = input.items.map(item => {
    requireValue(item && Number.isInteger(item.quantity) && item.quantity > 0 && item.quantity <= 1000000,
      'Use whole quantities between 1 and 1,000,000.');
    const description = field(item.description, 'description', 120);
    let unit: bigint;
    try { unit = parseAmount(item.price); }
    catch { throw new Problem(400, `Use a positive ${asset} price with at most 7 decimal places.`); }
    total += unit * BigInt(item.quantity);
    return { description, quantity: item.quantity, price: item.price };
  });
  const adjusted = validateExtras(input.extras, total);
  return { asset, dueDate, note, items: JSON.stringify(items), due: adjusted.total.toString(),
    extras: JSON.stringify(adjusted.extras) };
}

const billColumns = `key,number,asset,profile,extras,client,customer,dueDate,note,items,dueStroops,receivedStroops,
  created,issued,token,id,destination,afterLedger`;

export class Platform {
  readonly db: DatabaseSync;

  constructor(file: string) {
    this.db = new DatabaseSync(file);
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS merchants(
        id TEXT PRIMARY KEY, name TEXT NOT NULL, login TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, verifier TEXT NOT NULL,
        receiver TEXT UNIQUE, owner TEXT, ledger INTEGER, hash TEXT, checked TEXT,
        stale INTEGER NOT NULL DEFAULT 0, revision INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sessions(
        digest TEXT PRIMARY KEY, merchant TEXT NOT NULL REFERENCES merchants(id), expires INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS clients(
        merchant TEXT NOT NULL REFERENCES merchants(id), id TEXT NOT NULL, name TEXT NOT NULL, email TEXT NOT NULL,
        PRIMARY KEY(merchant,id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS bills(
        merchant TEXT NOT NULL, key TEXT NOT NULL, number INTEGER NOT NULL, client TEXT NOT NULL,
        customer TEXT NOT NULL, dueDate TEXT NOT NULL, note TEXT NOT NULL, items TEXT NOT NULL,
        dueStroops TEXT NOT NULL, receivedStroops TEXT NOT NULL DEFAULT '0', created TEXT NOT NULL,
        issued TEXT, token TEXT UNIQUE, id TEXT, destination TEXT UNIQUE, afterLedger INTEGER,
        PRIMARY KEY(merchant,key), UNIQUE(merchant,number), UNIQUE(merchant,id),
        FOREIGN KEY(merchant,client) REFERENCES clients(merchant,id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS transfers(
        eventId TEXT PRIMARY KEY, merchant TEXT NOT NULL REFERENCES merchants(id), bill TEXT,
        amount TEXT, reason TEXT, raw TEXT NOT NULL, ledger INTEGER NOT NULL, txHash TEXT NOT NULL,
        time TEXT NOT NULL, payer TEXT, FOREIGN KEY(merchant,bill) REFERENCES bills(merchant,key)
      ) STRICT;
      CREATE INDEX IF NOT EXISTS allocations ON transfers(merchant,bill,ledger);`);
    this.atomic(() => {
      if (!this.db.prepare('PRAGMA table_info(clients)').all().some(c => c.name === 'billingAddress')) {
        this.db.exec("ALTER TABLE clients ADD COLUMN billingAddress TEXT NOT NULL DEFAULT ''");
      }
      // Keep legacy XLM checkpoint rows and invoice references intact.
      for (const table of ['bills', 'transfers']) {
        if (!this.db.prepare(`PRAGMA table_info(${table})`).all().some(c => c.name === 'asset')) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN asset TEXT NOT NULL DEFAULT 'XLM'
            CHECK (asset IN ('XLM', 'USDC'))`);
        }
      }
      if (!this.db.prepare('PRAGMA table_info(transfers)').all().some(c => c.name === 'confirmation')) {
        this.db.exec('ALTER TABLE transfers ADD COLUMN confirmation TEXT');
      }
      const columns = this.db.prepare('PRAGMA table_info(bills)').all();
      for (const key of ['profile', 'extras']) {
        if (!columns.some(c => c.name === key)) {
          this.db.exec(`ALTER TABLE bills ADD COLUMN ${key} TEXT NOT NULL DEFAULT '{}'`);
        }
      }
      this.db.exec(`
        CREATE TRIGGER IF NOT EXISTS immutable_receipt BEFORE UPDATE ON transfers
          BEGIN SELECT RAISE(ABORT,'Append-only journal'); END;
        CREATE TRIGGER IF NOT EXISTS retain_receipt BEFORE DELETE ON transfers
          BEGIN SELECT RAISE(ABORT,'Append-only journal'); END;
        CREATE TABLE IF NOT EXISTS profiles(
          merchant TEXT PRIMARY KEY REFERENCES merchants(id), data TEXT NOT NULL
        ) STRICT;
        CREATE TABLE IF NOT EXISTS acknowledgements(
          merchant TEXT REFERENCES merchants(id), event TEXT NOT NULL, PRIMARY KEY(merchant,event)
        ) STRICT;
        UPDATE bills SET profile=json_object('name',(SELECT name FROM merchants WHERE id=bills.merchant),
          'prefix','INV') WHERE profile='{}';
        CREATE TABLE IF NOT EXISTS usdc_receivers(
          id TEXT PRIMARY KEY REFERENCES merchants(id), receiver TEXT UNIQUE, owner TEXT,
          ledger INTEGER, hash TEXT, checked TEXT, stale INTEGER NOT NULL DEFAULT 0,
          revision INTEGER NOT NULL DEFAULT 0
        ) STRICT;
        INSERT OR IGNORE INTO usdc_receivers(id) SELECT id FROM merchants;
        CREATE TRIGGER IF NOT EXISTS new_receiver_slot AFTER INSERT ON merchants
          BEGIN INSERT INTO usdc_receivers(id) VALUES(NEW.id); END;`);
    });
  }

  atomic<T>(work: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  async authenticate(input: Input, register: boolean) {
    const login = field(input.login, 'username', 40).toLowerCase();
    requireValue(/^[a-z0-9][a-z0-9._-]{2,39}$/.test(login), 'Use 3-40 letters, digits, dots, hyphens or underscores.');
    const password = input.password;
    requireValue(typeof password === 'string' && password.length >= 12 && password.length <= 256,
      'Use a password of 12 to 256 characters.');
    const existing = this.db.prepare('SELECT id,salt,verifier FROM merchants WHERE login=?').get(login) as
      { id: string; salt: string; verifier: string } | undefined;
    const salt = existing?.salt ?? token(16);
    const key = await derive(password, salt);
    const id = existing?.id ?? token(16);
    if (register) {
      const name = field(input.name, 'business name', 80);
      const created = this.db.prepare('INSERT OR IGNORE INTO merchants(id,name,login,salt,verifier) VALUES(?,?,?,?,?)')
        .run(id, name, login, salt, key.toString('hex'));
      requireValue(created.changes, 'Username unavailable.', 409);
    } else {
      requireValue(existing && timingSafeEqual(key, Buffer.from(existing.verifier, 'hex')), 'Incorrect username or password.', 401);
    }
    const session = token(32);
    this.db.prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    this.db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(session), id, Date.now() + lifetime * 1000);
    return session;
  }

  identify(session: string) {
    const row = this.db.prepare('SELECT merchant FROM sessions WHERE digest=? AND expires>?').get(digest(session), Date.now());
    requireValue(row, 'Sign in to continue.', 401);
    return String(row.merchant);
  }

  logout(session: string) {
    this.db.prepare('DELETE FROM sessions WHERE digest=?').run(digest(session));
  }

  profile(id: string): ReturnType<typeof validateProfile> & { preferredAsset: AssetCode } {
    const row = this.db.prepare('SELECT data FROM profiles WHERE merchant=?').get(id);
    return row ? JSON.parse(String(row.data)) : { ...validateProfile({ name: this.merchant(id).name }), preferredAsset: 'XLM' };
  }

  saveProfile(id: string, input: Input) {
    const profile = { ...validateProfile(input), preferredAsset: assetCode(input.preferredAsset) };
    this.atomic(() => {
      this.db.prepare('UPDATE merchants SET name=? WHERE id=?').run(profile.name, id);
      this.db.prepare(`INSERT INTO profiles VALUES(?,?) ON CONFLICT(merchant)
        DO UPDATE SET data=excluded.data`).run(id, JSON.stringify(profile));
    });
    return { ok: true };
  }

  acknowledge(id: string, input: Input) {
    const { ids, read } = input;
    requireValue(Array.isArray(ids) && ids.length > 0 && ids.length <= 100 && typeof read === 'boolean',
      'Select up to 100 activity items.');
    const write = this.db.prepare(read ? 'INSERT OR IGNORE INTO acknowledgements VALUES(?,?)' :
      'DELETE FROM acknowledgements WHERE merchant=? AND event=?');
    this.atomic(() => {
      for (const event of ids) write.run(id, field(event, 'activity ID', 180));
    });
    return { ok: true };
  }

  merchant(id: string, asset: AssetCode = 'XLM') {
    const record = this.db.prepare(`SELECT m.id,m.name,m.login,'${assetCode(asset)}' AS asset,
      r.receiver,r.owner,r.ledger,r.hash,r.checked,r.stale,r.revision
      FROM merchants m JOIN ${asset === 'XLM' ? 'merchants' : 'usdc_receivers'} r ON m.id=r.id WHERE m.id=?`)
      .get(id) as Merchant | undefined;
    requireValue(record, 'Workspace not found.', 404);
    return record;
  }

  saveClient(merchant: string, input: Input, id?: string) {
    const name = field(input.name, 'client name', 80);
    const email = field(input.email ?? '', 'client email', 160, true);
    requireValue(!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), 'Invalid email address.');
    const address = input.billingAddress === undefined ? null : billingAddress(input.billingAddress);
    if (id) {
      const client = this.db.prepare(`UPDATE clients SET name=?,email=?,billingAddress=COALESCE(?,billingAddress)
        WHERE merchant=? AND id=? RETURNING id,name,email,billingAddress`).get(name, email, address, merchant, id) as Client | undefined;
      requireValue(client, 'Client not found.', 404);
      return client;
    }
    id = token(16);
    this.db.prepare('INSERT INTO clients(merchant,id,name,email,billingAddress) VALUES(?,?,?,?,?)')
      .run(merchant, id, name, email, address ?? '');
    return { id, name, email, billingAddress: address ?? '' };
  }

  saveDraft(merchant: string, input: Input, key?: string) {
    const { asset, dueDate, note, items, due, extras } = invoiceInput(input);
    return this.atomic(() => {
      const client = input.client === '' ? this.saveClient(merchant, input).id : field(input.client, 'client', 32);
      const customer = this.db.prepare('SELECT name FROM clients WHERE merchant=? AND id=?').get(merchant, client);
      requireValue(customer, 'Client not found.', 404);
      // Defaults belong to the workspace, not to the public invoice.
      const { preferredAsset, terms, ...brand } = this.profile(merchant);
      const fields = [client, customer.name, dueDate, note, items, due, asset, JSON.stringify(brand), extras];
      if (key) {
        const saved = this.db.prepare(`UPDATE bills SET client=?,customer=?,dueDate=?,note=?,items=?,dueStroops=?,asset=?,profile=?,extras=?
          WHERE merchant=? AND key=? AND issued IS NULL`).run(...fields, merchant, key);
        requireValue(saved.changes, 'Draft not found.', 404);
      } else {
        key = token(16);
        this.db.prepare(`INSERT INTO bills(merchant,key,number,client,customer,dueDate,note,items,dueStroops,asset,profile,extras,created)
          VALUES(?,?,(SELECT COALESCE(MAX(number),0)+1 FROM bills WHERE merchant=?),?,?,?,?,?,?,?,?,?,?)`)
          .run(merchant, key, merchant, ...fields, new Date().toISOString());
      }
      return { key };
    });
  }

  bills(merchant: string) {
    return this.db.prepare(`SELECT ${billColumns} FROM bills WHERE merchant=? ORDER BY number DESC`).all(merchant) as Bill[];
  }

  private view(merchant: string, bill: Bill) {
    const { status, outstandingStroops, overpaidStroops } = totals(bill);
    const payments = this.db.prepare(`SELECT eventId,asset,amount,ledger,txHash,time,payer FROM transfers
      WHERE merchant=? AND bill=? AND asset=? ORDER BY ledger,eventId`).all(merchant, bill.key, bill.asset);
    return {
      ...bill, profile: JSON.parse(bill.profile) as Omit<ReturnType<typeof validateProfile>, 'terms'>,
      extras: JSON.parse(bill.extras) as ReturnType<typeof validateExtras>['extras'],
      items: JSON.parse(bill.items) as Item[], status: bill.issued ? status : 'Draft',
      outstandingStroops, overpaidStroops, payments,
    };
  }

  workspace(id: string) {
    const receiver = (asset: AssetCode) => {
      const { hash, revision, ...fields } = this.merchant(id, asset);
      return fields;
    };
    const receivers = { XLM: receiver('XLM'), USDC: receiver('USDC') };
    const clients = this.db.prepare('SELECT id,name,email,billingAddress FROM clients WHERE merchant=? ORDER BY name COLLATE NOCASE').all(id) as Client[];
    const unmatched = this.db.prepare(`SELECT eventId,asset,ledger,txHash,reason,time,payer,amount,
      CASE json_extract(raw,'$.contractId') WHEN ? THEN 'USDC' WHEN ? THEN 'XLM' END AS sentAsset
      FROM transfers WHERE merchant=? AND reason IS NOT NULL ORDER BY ledger DESC`)
      .all(assets.USDC.contract, assets.XLM.contract, id);
    const payouts = this.db.prepare(`SELECT eventId,asset,ledger,txHash,time,amount FROM transfers
      WHERE merchant=? AND bill IS NULL AND reason IS NULL AND amount IS NOT NULL
      ORDER BY ledger DESC,eventId DESC`).all(id);
    const invoices = this.bills(id).map(bill => ({
      ...this.view(id, bill), version: bill.issued ? null : draftVersion(bill),
    }));
    const acknowledged = this.db.prepare('SELECT event FROM acknowledgements WHERE merchant=? ORDER BY event')
      .all(id).map(row => String(row.event));
    return { merchant: receivers.XLM, receivers, clients, invoices, unmatched, payouts, acknowledged, profile: this.profile(id) };
  }

  checkout(token: string) {
    const row = this.db.prepare(`SELECT merchant,${billColumns} FROM bills WHERE token=? AND issued IS NOT NULL`)
      .get(token) as (Bill & { merchant: string }) | undefined;
    requireValue(row, 'Invoice not found.', 404);
    const { merchant, ...bill } = row;
    const { key, client, token: ignored, extras: { interval, ...extras }, ...details } = this.view(merchant, bill);
    const { receiver, owner, checked, stale, ledger, asset } = this.merchant(merchant, bill.asset);
    return { invoice: { ...details, extras }, asset, sac: assets[asset].contract,
      merchant: { name: details.profile.name, receiver, owner, checked, stale, ledger, asset } };
  }
}
