/** Reads an icon file named in a catalog entry; the path is as written in the entry. */
export type IconReader = (path: string) => { data: Uint8Array } | { error: string };

/** Largest icon file archsmith embeds in a diagram. */
export const MAX_ICON_BYTES = 1024 * 1024;

const ICON_BASE_STYLE = "image;html=1;aspect=fixed;imageAspect=0;verticalLabelPosition=bottom;verticalAlign=top;align=center;";

const TYPES: Record<string, { mime: string; matches(data: Uint8Array): boolean }> = {
  svg: { mime: "image/svg+xml", matches: (d) => /<svg[\s>]/i.test(new TextDecoder().decode(d.subarray(0, 4096))) },
  png: { mime: "image/png", matches: (d) => d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47 },
  jpg: { mime: "image/jpeg", matches: (d) => d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff },
  jpeg: { mime: "image/jpeg", matches: (d) => d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff },
};

function base64(data: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < data.length; i += 0x8000) binary += String.fromCharCode(...data.subarray(i, i + 0x8000));
  return btoa(binary);
}

/**
 * The draw.io image style for an entry's `icon`: an https URL is referenced,
 * a file is embedded as draw.io's `data:<mime>,<base64>` form (draw.io style
 * values cannot hold the `;` of a standard data URI).
 */
export function iconStyle(ref: string, readIcon: IconReader | undefined): { style: string } | { error: string } {
  if (/^[a-z][a-z0-9+.-]*:/i.test(ref)) {
    if (!/^https:\/\//i.test(ref)) return { error: `icon "${ref}" must be a file path or an https URL` };
    if (/[;\s]/.test(ref)) return { error: `icon URL "${ref}" must not contain ";" or spaces` };
    return { style: `${ICON_BASE_STYLE}image=${ref};` };
  }
  const ext = /\.([a-z]+)$/i.exec(ref)?.[1]?.toLowerCase();
  const type = ext ? TYPES[ext] : undefined;
  if (!type) return { error: `icon "${ref}" must be an .svg, .png or .jpg file` };
  if (!readIcon) return { error: `icon "${ref}" is a file, and icon files need a catalog read from disk` };
  const read = readIcon(ref);
  if ("error" in read) return { error: `cannot read icon "${ref}": ${read.error}` };
  if (read.data.length > MAX_ICON_BYTES) return { error: `icon "${ref}" is larger than 1 MB` };
  if (!type.matches(read.data)) return { error: `icon "${ref}" is not a valid .${ext} file` };
  return { style: `${ICON_BASE_STYLE}image=data:${type.mime},${base64(read.data)};` };
}
