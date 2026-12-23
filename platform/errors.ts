export class Problem extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function requireValue(value: unknown, message: string, status = 400): asserts value {
  if (!value) throw new Problem(status, message);
}
