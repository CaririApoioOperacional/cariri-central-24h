export const PATH: string;
export const MAX_BODY: number;
export function makeVerifier(options: {secret: string; clock?: () => number; maxNonces?: number}): (body: Buffer, headers: Headers) => boolean;
