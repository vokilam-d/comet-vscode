import colorNames from 'color-name';

/** Channels from 0 to 1. */
export interface Color {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?(?:%|deg|turn|rad)?|none/gi;

/** Reads a hex, named, `rgb()`, `hsl()` or `oklch()` color; anything else, `var()` included, gives `undefined`. */
export function parseColor(value: string): Color | undefined {
  const text = value.trim().toLowerCase();
  if (text === 'transparent') {
    return { red: 0, green: 0, blue: 0, alpha: 0 };
  }
  if (Object.hasOwn(colorNames, text)) {
    const [red, green, blue] = colorNames[text as keyof typeof colorNames];
    return { red: red / 255, green: green / 255, blue: blue / 255, alpha: 1 };
  }
  const hex = /^#([\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/.exec(text)?.[1];
  if (hex) {
    const digits = hex.length < 6 ? hex.replace(/./g, '$&$&') : hex;
    const [red, green, blue, alpha = 1] = digits.match(/../g)!.map(pair => parseInt(pair, 16) / 255);
    return { red, green, blue, alpha };
  }
  const call = /^(rgb|hsl|oklch)a?\(([^()]*)\)$/.exec(text);
  const parts: string[] = call?.[2].match(NUMBER) ?? [];
  // Anything between the numbers but separators means a syntax this does not know.
  if (!call || parts.length < 3 || parts.length > 4 || /[^\s,/]/.test(call[2].replace(NUMBER, ''))) {
    return undefined;
  }
  const alpha = clamp(parts[3] === undefined ? 1 : amount(parts[3], 1));
  const [a, b, c] = parts;
  if (call[1] === 'rgb') {
    const [red, green, blue] = [a, b, c].map(part => clamp(amount(part, 255) / 255));
    return { red, green, blue, alpha };
  }
  return { ...(call[1] === 'hsl' ? hsl(a, b, c) : oklch(a, b, c)), alpha };
}

export function toHex({ red, green, blue }: Color): string {
  return `#${[red, green, blue].map(channel => Math.round(channel * 255).toString(16).padStart(2, '0')).join('')}`;
}

function hsl(h: string, s: string, l: string): Omit<Color, 'alpha'> {
  const [hue, saturation, lightness] = [degrees(h), clamp(percent(s)), clamp(percent(l))];
  const channel = (n: number): number => {
    const k = (n + hue / 30) % 12;
    return lightness - saturation * Math.min(lightness, 1 - lightness) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return { red: channel(0), green: channel(8), blue: channel(4) };
}

/** The conversion in CSS Color 4; colors outside sRGB are clipped. */
function oklch(l: string, c: string, h: string): Omit<Color, 'alpha'> {
  const lightness = amount(l, 1);
  const chroma = amount(c, 0.4);
  const hue = degrees(h) * Math.PI / 180;
  const [a, b] = [chroma * Math.cos(hue), chroma * Math.sin(hue)];
  const long = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const medium = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const short = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const gamma = (channel: number): number => {
    return clamp(channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055);
  };
  return {
    red: gamma(4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short),
    green: gamma(-1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short),
    blue: gamma(-0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short),
  };
}

/** A number as it is, a percentage as its share of `whole`. */
function amount(part: string, whole: number): number {
  return part === 'none' ? 0 : part.endsWith('%') ? parseFloat(part) / 100 * whole : parseFloat(part);
}

/** `50%` and the newer unitless `50` are the same. */
function percent(part: string): number {
  return part === 'none' ? 0 : parseFloat(part) / 100;
}

function degrees(part: string): number {
  const unit = part.endsWith('turn') ? 360 : part.endsWith('rad') ? 180 / Math.PI : 1;
  return part === 'none' ? 0 : ((parseFloat(part) * unit) % 360 + 360) % 360;
}

function clamp(value: number): number {
  return Math.min(1, Math.max(0, value));
}
