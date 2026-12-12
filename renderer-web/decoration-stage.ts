// Bound allocations before handing encoded images to Pixi's texture cache.
export function decodedBytes(uri: string): number {
  try {
    const comma = uri.indexOf(',');
    const header = uri.slice(0, comma);
    const bytes = header.endsWith(';base64') ? atob(uri.slice(comma + 1)) : decodeURIComponent(uri.slice(comma + 1));
    const u8 = (i: number) => bytes.charCodeAt(i);
    const u16 = (i: number) => u8(i) * 256 + u8(i + 1);
    const u32 = (i: number) => u16(i) * 65536 + u16(i + 2);
    const le = (i: number) => u8(i) + u8(i + 1) * 256 + u8(i + 2) * 65536;
    if (header.includes('svg')) {
      const tag = bytes.match(/<svg\b[^>]+>/i)?.[0] ?? '';
      const dim = (key: string) => Math.ceil(Number(tag.match(new RegExp('\\s' + key + '\\s*=\\s*["\']([0-9.]+)(?:px)?["\']', 'i'))?.[1]));
      return dim('width') * dim('height') * 4;
    }
    if (bytes.slice(1, 4) === 'PNG') return u32(16) * u32(20) * 4;
    if (bytes.slice(8, 12) === 'WEBP') {
      const kind = bytes.slice(12, 16);
      if (kind === 'VP8X') return (1 + le(24)) * (1 + le(27)) * 4;
      if (kind === 'VP8L') return (1 + (le(21) & 16383)) * (1 + ((le(22) >> 6) & 16383)) * 4;
      if (kind === 'VP8 ') return (le(26) & 16383) * (le(28) & 16383) * 4;
    }
    if (u16(0) === 0xffd8) {
      for (let i = 2; i + 9 < bytes.length && u8(i) === 255; i += u16(i + 2) + 2) {
        if ([192, 193, 194].includes(u8(i + 1))) return u16(i + 5) * u16(i + 7) * 4;
      }
    }
  } catch {
    // Unknown or corrupt images are optional.
  }
  return Infinity;
}

export class DecorationStage {
  private sizes = new Map<string, number>();
  private serial = 0;

  invalidate() { this.serial++; }

  resident(pixi: any, uris: Set<string>) {
    return [...uris].every(uri => this.sizes.has(uri) && pixi.utils?.TextureCache?.[uri]?.valid);
  }

  async prepare(pixi: any, uris: Set<string>, pinned: Set<string>) {
    const serial = ++this.serial;
    let total = Array.from(this.sizes.values()).reduce((n, bytes) => n + bytes, 0);
    for (const uri of uris) {
      const bytes = this.sizes.get(uri) ?? decodedBytes(uri);
      if (!(bytes > 0 && bytes <= 4 * 1024 * 1024)) return false;
      if (!this.sizes.has(uri)) total += bytes;
      for (const [old, cost] of this.sizes) {
        if (total <= 12 * 1024 * 1024 && this.sizes.size < 64) break;
        if (pinned.has(old) || uris.has(old)) continue;
        pixi.utils?.TextureCache?.[old]?.destroy(true);
        this.sizes.delete(old);
        total -= cost;
      }
      if (total > 12 * 1024 * 1024) return false;
      this.sizes.set(uri, bytes);
      const texture = pixi.Texture.from(uri);
      if (!texture.valid) {
        const base = texture.baseTexture;
        const ok = await new Promise<boolean>(resolve => {
          const loaded = () => finish(true);
          const failed = () => finish(false);
          const finish = (value: boolean) => {
            base.off('loaded', loaded);
            base.off('error', failed);
            resolve(value);
          };
          base.once('loaded', loaded);
          base.once('error', failed);
        });
        if (!ok || serial !== this.serial || !texture.valid) return false;
      }
    }
    return serial === this.serial;
  }
}
