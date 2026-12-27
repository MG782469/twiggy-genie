import Image from "next/image";
import photos from "./dish-photos.json";

/** The dataset has no photos. These are freely licensed ones of the same kind of dish, credited on /credits. */
const PHOTOS = photos as Record<string, { file: string }>;

/** For a dish without a good free photo there is a drawing, seen from above. */
type Kind = "curry" | "rice" | "noodles" | "salad" | "balls" | "bun" | "dosa" | "roll" | "flat" | "square" | "thali";

/** First match wins: kind, main colour, colour of the pieces. */
const LOOKS: [RegExp, Kind, string, string][] = [
  [/thali/i, "thali", "#e2a63a", "#c4512d"],
  [/dosa/i, "dosa", "#d98f35", "#f6ecd2"],
  [/egg (biryani|fried)/i, "rice", "#e9b84a", "#fff4d6"],
  [/(chicken|mutton) biryani/i, "rice", "#e0942f", "#8f3f1f"],
  [/paneer biryani/i, "rice", "#e6a53a", "#fff1d0"],
  [/schezwan/i, "rice", "#d4572e", "#5d9a3c"],
  [/lemon rice|khichdi/i, "rice", "#f0c53c", "#a4622a"],
  [/upma|jeera/i, "rice", "#efe0b8", "#8a6a35"],
  [/biryani|rice/i, "rice", "#e6a53a", "#5d9a3c"],
  [/noodle/i, "noodles", "#e3ab45", "#cf4a2c"],
  [/salad|sprouts/i, "salad", "#7fb24a", "#d8452f"],
  [/bowl/i, "salad", "#8bb552", "#a55a28"],
  [/idli/i, "balls", "#d9822f", "#fbf7ec"],
  [/rasmalai/i, "balls", "#f8e6a8", "#fff8dc"],
  [/gulab/i, "balls", "#e7b45c", "#7a3517"],
  [/pani puri|medu vada|manchurian/i, "balls", "#c98a45", "#b8692a"],
  [/vada pav|pav bhaji|dabeli/i, "bun", "#e0a050", "#b9471f"],
  [/roll/i, "roll", "#dfaa62", "#b4532a"],
  [/paratha|bhature/i, "flat", "#e0a657", "#a7672a"],
  [/brownie/i, "square", "#5b3020", "#8a5236"],
  [/chikki/i, "square", "#c4812f", "#eccb8d"],
  [/custard/i, "curry", "#f7d876", "#dd4f55"],
  [/bhel/i, "salad", "#dcae58", "#b5432a"],
  [/makhani/i, "curry", "#7d3a22", "#5c2817"],
  [/fish|prawn|crab/i, "curry", "#dc7433", "#f6b795"],
  [/chilli paneer|kung pao/i, "curry", "#a8351f", "#f0c98f"],
  [/paneer/i, "curry", "#dd6b2c", "#fff3da"],
  [/butter/i, "curry", "#e07a35", "#b04c22"],
];
const round = (n: number) => Math.round(n * 10) / 10;
/** Even spread on a disc, the same on every render. */
const spread = (count: number, gap: number) =>
  Array.from({ length: count }, (_, i) => {
    const angle = i * 2.4;
    const r = gap * Math.sqrt(i + 0.4);
    return { x: round(32 + r * Math.cos(angle)), y: round(32 + r * Math.sin(angle)), turn: (i * 67) % 180 };
  });
const LEAF = "#4f9440";

function Leaves({ at }: { at: { x: number; y: number; turn: number }[] }) {
  return at.map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx="2.6" ry="1.2" fill={LEAF} transform={`rotate(${p.turn} ${p.x} ${p.y})`} />);
}

function Food({ kind, base, bit }: { kind: Kind; base: string; bit: string }) {
  const disc = <circle cx="32" cy="32" r="22" fill={base} />;
  switch (kind) {
    case "rice": return (
      <>
        {disc}
        {spread(34, 3.5).map((p, i) => <line key={i} x1={p.x - 1.8} x2={p.x + 1.8} y1={p.y} y2={p.y} stroke="#fff" strokeOpacity={i % 3 ? 0.55 : 0.9} strokeWidth="1.4" strokeLinecap="round" transform={`rotate(${p.turn} ${p.x} ${p.y})`} />)}
        {spread(5, 7).map((p, i) => <rect key={i} x={p.x - 3.5} y={p.y - 2.6} width="7" height="5.2" rx="2.2" fill={bit} transform={`rotate(${p.turn} ${p.x} ${p.y})`} />)}
        <Leaves at={spread(9, 6).slice(5)} />
      </>
    );
    case "noodles": return (
      <>
        {disc}
        {[[32, 32, 18], [28, 30, 12], [37, 35, 11], [31, 38, 9], [36, 26, 9], [32, 32, 5]].map(([x, y, r], i) => <circle key={i} cx={x} cy={y} r={r} fill="none" stroke={i % 2 ? "#f8d98f" : "#c98a2c"} strokeWidth="1.8" />)}
        {spread(6, 7).map((p, i) => <rect key={i} x={p.x - 3.5} y={p.y - 1} width="7" height="2" rx="1" fill={i % 2 ? LEAF : bit} transform={`rotate(${p.turn} ${p.x} ${p.y})`} />)}
      </>
    );
    case "salad": return (
      <>
        {disc}
        {spread(16, 4.8).map((p, i) => <ellipse key={i} cx={p.x} cy={p.y} rx="5" ry="2.8" fill={i % 2 ? "#5f9a3a" : "#a5cc6b"} transform={`rotate(${p.turn} ${p.x} ${p.y})`} />)}
        {spread(6, 7).map((p, i) => <circle key={i} cx={p.x} cy={p.y} r="2.9" fill={i % 3 === 2 ? "#fff3da" : bit} />)}
      </>
    );
    case "balls": return (
      <>
        {disc}
        {[[25, 27], [39, 28], [32, 40]].map(([x, y], i) => (
          <g key={i}><circle cx={x} cy={y} r="7.6" fill={bit} /><circle cx={x - 2.2} cy={y - 2.4} r="2" fill="#fff" fillOpacity="0.45" /></g>
        ))}
        <Leaves at={[{ x: 32, y: 31, turn: 20 }, { x: 22, y: 39, turn: 80 }]} />
      </>
    );
    case "bun": return (
      <>
        <circle cx="32" cy="32" r="22" fill={bit} />
        {[[24, 27], [40, 37]].map(([x, y], i) => (
          <g key={i}><rect x={x - 10} y={y - 9} width="20" height="18" rx="7" fill={base} /><path d={`M${x - 6} ${y - 4}q6-4 12 0`} stroke="#fff" strokeOpacity="0.5" strokeWidth="2" fill="none" strokeLinecap="round" /></g>
        ))}
        <Leaves at={[{ x: 40, y: 22, turn: 40 }, { x: 23, y: 43, turn: 110 }, { x: 33, y: 47, turn: 10 }]} />
      </>
    );
    case "dosa": return (
      <>
        <rect x="8" y="27" width="48" height="15" rx="7.5" fill={base} transform="rotate(-24 32 34)" />
        <path d="M13 41L51 24" stroke="#a8621f" strokeWidth="1.6" strokeLinecap="round" />
        <path d="M18 43L52 28" stroke="#f3c98b" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="22" cy="21" r="7" fill="#fff" /><circle cx="22" cy="21" r="5.4" fill={bit} />
        <circle cx="43" cy="45" r="7" fill="#fff" /><circle cx="43" cy="45" r="5.4" fill="#cf5a2b" />
        <Leaves at={[{ x: 22, y: 21, turn: 30 }, { x: 43, y: 45, turn: 120 }]} />
      </>
    );
    case "roll": return (
      <>
        {[22, 33].map((y, i) => (
          <g key={y} transform="rotate(-28 32 32)"><rect x="12" y={y} width="40" height="10" rx="5" fill={base} /><rect x={i ? 12 : 42} y={y} width="10" height="10" rx="5" fill={bit} /><path d={`M24 ${y + 3}h14`} stroke="#fff" strokeOpacity="0.5" strokeWidth="1.6" strokeLinecap="round" /></g>
        ))}
        <Leaves at={[{ x: 44, y: 45, turn: 20 }, { x: 19, y: 20, turn: 70 }]} />
      </>
    );
    case "flat": return (
      <>
        <circle cx="30" cy="33" r="19" fill={base} />
        {spread(12, 4.6).map((p, i) => <ellipse key={i} cx={p.x - 2} cy={p.y + 1} rx="2.6" ry="1.7" fill={bit} fillOpacity="0.55" />)}
        <circle cx="46" cy="21" r="7.5" fill="#fff" /><circle cx="46" cy="21" r="5.8" fill="#c5552a" />
      </>
    );
    case "square": return [[17, 19], [34, 18], [25, 34]].map(([x, y], i) => (
      <g key={i}><rect x={x} y={y} width="14" height="13" rx="2.5" fill={base} /><path d={`M${x + 3} ${y + 4}h5M${x + 6} ${y + 8}h5`} stroke={bit} strokeWidth="1.8" strokeLinecap="round" /></g>
    ));
    case "thali": return (
      <>
        <circle cx="32" cy="32" r="9" fill="#fff8e6" />
        {["#c4512d", "#e2a63a", "#5f9a3a", "#7d3a22", "#f8e6a8"].map((fill, i) => {
          const a = i * 1.257;
          return <g key={fill}><circle cx={round(32 + 16.5 * Math.cos(a))} cy={round(32 + 16.5 * Math.sin(a))} r="7" fill="#d8d5e0" /><circle cx={round(32 + 16.5 * Math.cos(a))} cy={round(32 + 16.5 * Math.sin(a))} r="5.5" fill={fill} /></g>;
        })}
      </>
    );
    default: return (
      <>
        {disc}
        <path d="M18 34c5-11 23-12 27-2s-12 15-16 7 7-10 10-5" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="2.2" strokeLinecap="round" />
        {spread(6, 6.8).map((p, i) => <rect key={i} x={p.x - 3.6} y={p.y - 3.2} width="7.2" height="6.4" rx="2" fill={bit} transform={`rotate(${p.turn} ${p.x} ${p.y})`} />)}
        <Leaves at={spread(11, 5.6).slice(6)} />
      </>
    );
  }
}

export function DishArt({ name, className = "size-14" }: { name: string; className?: string }) {
  const photo = PHOTOS[name.replace(/ \(.*\)$/, "")];
  if (photo) {
    return <Image src={`/dishes/${photo.file}`} alt="" width={440} height={440} unoptimized className={`shrink-0 rounded-full border-[3px] border-white object-cover shadow-sm ring-1 ring-ink/10 ${className}`} />;
  }
  const [, kind, base, bit] = LOOKS.find(([pattern]) => pattern.test(name)) ?? [null, "curry" as const, "#c65a2b", "#8d3a1c"];
  return (
    <svg aria-hidden viewBox="0 0 64 64" className={`shrink-0 ${className}`}>
      <circle cx="32" cy="33.5" r="29.5" fill="#1d1b2e" fillOpacity="0.1" />
      <circle cx="32" cy="32" r="29.5" fill="#fff" />
      <circle cx="32" cy="32" r="25.5" fill="#f1eff5" />
      <Food kind={kind} base={base} bit={bit} />
    </svg>
  );
}
