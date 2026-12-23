const MASK_64 = (1n << 64n) - 1n;

class SplitMix64 {
  private state: bigint;

  constructor(seed: bigint) {
    this.state = seed & MASK_64;
  }

  next(): bigint {
    this.state = (this.state + 0x9e3779b97f4a7c15n) & MASK_64;
    let z = this.state;
    z = ((z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n) & MASK_64;
    z = ((z ^ (z >> 27n)) * 0x94d049bb133111ebn) & MASK_64;
    return (z ^ (z >> 31n)) & MASK_64;
  }
}

const rng = new SplitMix64(0x51a9c0de1234abcdn);

export const ZOBRIST_PIECE: bigint[][] = Array.from({ length: 12 }, () =>
  Array.from({ length: 64 }, () => rng.next()),
);

export const ZOBRIST_CASTLE: bigint[] = Array.from({ length: 16 }, () => rng.next());

export const ZOBRIST_EP: bigint[][] = Array.from({ length: 2 }, () =>
  Array.from({ length: 65 }, () => rng.next()),
);

export const ZOBRIST_KO: bigint[][] = Array.from({ length: 2 }, () =>
  Array.from({ length: 65 }, () => rng.next()),
);
