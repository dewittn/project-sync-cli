export class RefusedCall extends Error {}

export function invalid(reason: string): RefusedCall {
  return new RefusedCall(`Invalid arguments: ${reason}`);
}
