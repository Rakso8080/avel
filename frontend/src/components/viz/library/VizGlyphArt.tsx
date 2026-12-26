"use client";

/**
 * Thumbnail art for the Visualization Library.
 * Pure SVG line-work per catalog glyph, tinted with the card accent. No WebGL
 * is created in the library grid, so the page stays fast on every device.
 */
import { useId } from "react";
import type { VizGlyph } from "@/lib/viz/catalog";

export function VizGlyphArt({ glyph, accent, className = "" }: { glyph: VizGlyph; accent: string; className?: string }) {
  const uid = useId().replace(/:/g, "");
  const arc = `${uid}-arc`;
  const soft = `${uid}-soft`;
  const sphere = `${uid}-sphere`;
  const terrain = `${uid}-terrain`;
  const clip = `${uid}-clip`;

  return (
    <svg viewBox="0 0 320 180" preserveAspectRatio="xMidYMid slice" className={className} aria-hidden="true">
      <defs>
        <radialGradient id={soft} cx="50%" cy="45%" r="60%">
          <stop offset="0%" stopColor={accent} stopOpacity="0.30" />
          <stop offset="100%" stopColor={accent} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={sphere} cx="34%" cy="28%" r="80%">
          <stop offset="0%" stopColor="#23486b" />
          <stop offset="52%" stopColor="#0e2238" />
          <stop offset="100%" stopColor="#050c16" />
        </radialGradient>
        <linearGradient id={arc} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor={accent} stopOpacity="0.9" />
          <stop offset="100%" stopColor={accent} stopOpacity="0.15" />
        </linearGradient>
        <linearGradient id={terrain} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={accent} stopOpacity="0.42" />
          <stop offset="100%" stopColor={accent} stopOpacity="0.02" />
        </linearGradient>
        <clipPath id={clip}>
          <circle cx="160" cy="92" r="46" />
        </clipPath>
      </defs>

      {/* shared quiet grid */}
      <g stroke="#ffffff" strokeOpacity="0.045" strokeWidth="1">
        {[40, 80, 120, 160, 200, 240, 280].map((x) => (
          <line key={`v${x}`} x1={x} y1="0" x2={x} y2="180" />
        ))}
        {[30, 60, 90, 120, 150].map((y) => (
          <line key={`h${y}`} x1="0" y1={y} x2="320" y2={y} />
        ))}
      </g>
      <ellipse cx="160" cy="92" rx="128" ry="74" fill={`url(#${soft})`} />

      {glyph === "globe" && (
        <g>
          <circle cx="160" cy="92" r="62" fill="none" stroke={accent} strokeOpacity="0.2" strokeDasharray="2 6" />
          <circle cx="160" cy="92" r="52" fill={`url(#${sphere})`} stroke={accent} strokeOpacity="0.55" strokeWidth="1.2" />
          <g fill="none" stroke={accent} strokeOpacity="0.26" strokeWidth="0.8">
            <ellipse cx="160" cy="92" rx="52" ry="15" />
            <ellipse cx="160" cy="92" rx="46" ry="30" />
            <ellipse cx="160" cy="92" rx="24" ry="51" />
            <ellipse cx="160" cy="92" rx="8" ry="51" />
          </g>
          <path d="M 130 62 Q 168 14 210 104" fill="none" stroke="#ffb056" strokeOpacity="0.75" strokeWidth="1.4" strokeDasharray="1 0" />
          <path d="M 102 112 Q 158 58 212 70" fill="none" stroke={accent} strokeOpacity="0.5" strokeWidth="1" />
          {[
            [128, 66],
            [188, 58],
            [204, 104],
            [146, 120],
            [112, 96],
          ].map(([x, y], i) => (
            <g key={i}>
              <circle cx={x} cy={y} r="5.5" fill="none" stroke={i === 2 ? "#ffb056" : accent} strokeOpacity="0.55" />
              <circle cx={x} cy={y} r="2.4" fill={i % 2 === 0 ? accent : "#ffb056"} />
            </g>
          ))}
          <ellipse cx="143" cy="70" rx="12" ry="7" fill="#ffffff" opacity="0.09" transform="rotate(-28 143 70)" />
        </g>
      )}

      {glyph === "flow" && (
        <g>
          <circle cx="160" cy="94" r="58" fill={`url(#${sphere})`} stroke={accent} strokeOpacity="0.22" strokeWidth="1" opacity="0.85" />
          <g fill="none" stroke={accent} strokeOpacity="0.14" strokeWidth="0.8">
            <ellipse cx="160" cy="94" rx="58" ry="18" />
            <ellipse cx="160" cy="94" rx="26" ry="57" />
          </g>
          <path d="M 58 126 Q 140 6 262 72" fill="none" stroke={accent} strokeWidth="2" strokeOpacity="0.8" />
          <path d="M 78 72 Q 168 18 250 128" fill="none" stroke="#ffb056" strokeWidth="1.6" strokeOpacity="0.65" />
          <path d="M 100 146 Q 178 62 268 106" fill="none" stroke="#9bb8d8" strokeWidth="1.2" strokeOpacity="0.5" />
          <path d="M 58 126 Q 140 6 262 72" fill="none" stroke="#ffffff" strokeOpacity="0.35" strokeWidth="0.6" strokeDasharray="1 9" />
          {[
            [132, 55, accent],
            [186, 30, "#ffffff"],
            [226, 90, "#ffb056"],
            [162, 104, "#ffb056"],
            [126, 118, "#9bb8d8"],
            [224, 114, accent],
          ].map(([x, y, c], i) => (
            <circle key={i} cx={x as number} cy={y as number} r={i % 2 === 0 ? 2.6 : 2} fill={c as string} />
          ))}
          {[
            [58, 126],
            [262, 72],
            [78, 72],
            [250, 128],
          ].map(([x, y], i) => (
            <g key={`e${i}`}>
              <circle cx={x} cy={y} r="7" fill="none" stroke={i < 2 ? accent : "#ffb056"} strokeOpacity="0.5" />
              <circle cx={x} cy={y} r="2.4" fill={i < 2 ? accent : "#ffb056"} />
            </g>
          ))}
        </g>
      )}

      {glyph === "network" && (
        <g>
          {[
            [238, 76],
            [212, 132],
            [160, 148],
            [106, 132],
            [82, 82],
            [114, 42],
            [194, 36],
          ].map(([x, y], i) => {
            const strong = i === 0 || i === 3 || i === 5;
            return (
              <g key={i}>
                <line x1="160" y1="92" x2={x} y2={y} stroke={strong ? accent : "#ffffff"} strokeOpacity={strong ? 0.55 : 0.14} strokeWidth={strong ? 1.3 : 1} />
                <circle cx={x} cy={y} r={i === 0 ? 6 : 4.4} fill="#0b1929" stroke={i === 0 ? "#ffb056" : accent} strokeOpacity={i === 0 ? 0.9 : 0.7} strokeWidth="1.2" />
                {i === 0 && <circle cx={x} cy={y} r="10.5" fill="none" stroke="#ffb056" strokeOpacity="0.35" />}
              </g>
            );
          })}
          <line x1="238" y1="76" x2="212" y2="132" stroke={accent} strokeOpacity="0.25" />
          <line x1="106" y1="132" x2="82" y2="82" stroke={accent} strokeOpacity="0.25" />
          <line x1="114" y1="42" x2="194" y2="36" stroke={accent} strokeOpacity="0.25" />
          <circle cx="160" cy="92" r="21" fill={`url(#${soft})`} />
          <circle cx="160" cy="92" r="11" fill="#0f2438" stroke={accent} strokeWidth="1.6" />
          <circle cx="160" cy="92" r="4" fill={accent} />
          <circle cx="160" cy="92" r="17" fill="none" stroke={accent} strokeOpacity="0.35" strokeDasharray="2 4" />
        </g>
      )}

      {glyph === "correlation" && (
        <g>
          {(() => {
            const nodes: [number, number][] = [
              [110, 64],
              [152, 48],
              [198, 70],
              [232, 112],
              [184, 130],
              [124, 120],
              [92, 102],
              [162, 94],
            ];
            const links: [number, number, string, number, boolean?][] = [
              [0, 1, accent, 1.6],
              [1, 2, accent, 1.6],
              [2, 3, accent, 1.3],
              [3, 4, accent, 1.2],
              [4, 5, accent, 1.4],
              [5, 6, accent, 1.3],
              [6, 0, accent, 1.4],
              [0, 7, accent, 1.8],
              [2, 7, accent, 1.8],
              [5, 7, accent, 1.8],
              [3, 0, "#ffb056", 1.1, true],
              [6, 2, "#ffffff", 0.8, true],
              [4, 1, accent, 0.8],
              [3, 7, accent, 0.7],
            ];
            return (
              <>
                <circle cx="162" cy="90" r="52" fill="none" stroke={accent} strokeOpacity="0.12" strokeDasharray="2 6" />
                {links.map(([a, b, c, w, dashed], i) => (
                  <line
                    key={i}
                    x1={nodes[a][0]}
                    y1={nodes[a][1]}
                    x2={nodes[b][0]}
                    y2={nodes[b][1]}
                    stroke={c}
                    strokeOpacity={dashed ? 0.45 : 0.55}
                    strokeWidth={w}
                    strokeDasharray={dashed ? "3 4" : undefined}
                  />
                ))}
                {nodes.map(([x, y], i) => (
                  <g key={i}>
                    {i === 7 && <circle cx={x} cy={y} r="13" fill="none" stroke="#ffffff" strokeOpacity="0.4" />}
                    <circle cx={x} cy={y} r={i === 7 ? 7 : i % 3 === 0 ? 5.4 : 4.2} fill={i === 7 ? accent : i % 4 === 1 ? "#6aa8e8" : "#0c1b2c"} stroke={accent} strokeWidth="1.3" />
                  </g>
                ))}
              </>
            );
          })()}
        </g>
      )}

      {glyph === "sectors" && (
        <g>
          <line x1="160" y1="34" x2="160" y2="150" stroke="#ffffff" strokeOpacity="0.2" strokeDasharray="3 5" />
          <line x1="66" y1="92" x2="254" y2="92" stroke="#ffffff" strokeOpacity="0.2" strokeDasharray="3 5" />
          <rect x="64" y="34" width="92" height="54" fill={accent} fillOpacity="0.06" />
          <rect x="164" y="34" width="92" height="54" fill="#ffb056" fillOpacity="0.05" />
          <rect x="64" y="96" width="92" height="54" fill="#6aa8e8" fillOpacity="0.05" />
          <rect x="164" y="96" width="92" height="54" fill="#ffffff" fillOpacity="0.025" />
          <g fill="none" strokeLinecap="round" strokeWidth="1.8">
            <path d="M 160 92 C 178 84, 188 68, 204 58" stroke={accent} />
            <path d="M 160 92 C 140 86, 122 64, 112 48" stroke="#ffb056" />
            <path d="M 160 92 C 180 102, 204 112, 224 126" stroke="#6aa8e8" />
            <path d="M 160 92 C 140 100, 118 112, 104 132" stroke="#8ea4ba" />
          </g>
          <g>
            <circle cx="206" cy="56" r="5.5" fill={accent} />
            <circle cx="206" cy="56" r="10" fill="none" stroke={accent} strokeOpacity="0.4" />
            <circle cx="111" cy="46" r="4.6" fill="#ffb056" />
            <circle cx="225" cy="127" r="4.6" fill="#6aa8e8" />
            <circle cx="103" cy="133" r="4.6" fill="#8ea4ba" />
            <circle cx="160" cy="92" r="2.2" fill="#ffffff" opacity="0.7" />
          </g>
          <g fill="#ffffff" fillOpacity="0.35" fontSize="7" fontFamily="monospace">
            <text x="68" y="46">RS+ · MOM+</text>
            <text x="190" y="46">RS+ · MOM−</text>
            <text x="68" y="142">RS− · MOM+</text>
            <text x="190" y="142">RS− · MOM−</text>
          </g>
        </g>
      )}

      {glyph === "terrain" && (
        <g>
          <path d="M 26 150 L 26 122 L 60 98 L 94 112 L 128 64 L 160 80 L 192 40 L 226 86 L 258 70 L 294 116 L 294 150 Z" fill={`url(#${terrain})`} />
          <path d="M 26 150 L 26 122 L 60 98 L 94 112 L 128 64 L 160 80 L 192 40 L 226 86 L 258 70 L 294 116 L 294 150" fill="none" stroke={accent} strokeWidth="1.8" strokeOpacity="0.9" strokeLinejoin="round" />
          <g fill="none" stroke="#ffffff" strokeOpacity="0.16" strokeWidth="0.9">
            {[40, 65, 90, 115, 138].map((y) => (
              <path key={y} d={`M 26 ${y + 14} C 90 ${y - 6}, 150 ${y + 22}, 204 ${y - 2} S 268 ${y + 12}, 294 ${y + 2}`} />
            ))}
            {[52, 78, 104, 130, 156, 182, 208, 234, 260, 286].map((x) => (
              <line key={x} x1={x} y1="150" x2={x} y2={56 + ((x * 7) % 26)} strokeOpacity="0.09" />
            ))}
          </g>
          <g fill={accent}>
            <circle cx="192" cy="40" r="3.2" />
            <circle cx="192" cy="40" r="8" fill="none" stroke={accent} strokeOpacity="0.35" />
            <circle cx="128" cy="64" r="2.4" fillOpacity="0.8" />
            <circle cx="60" cy="98" r="2" fillOpacity="0.6" />
          </g>
          <line x1="26" y1="152" x2="294" y2="152" stroke="#ffffff" strokeOpacity="0.2" />
        </g>
      )}

      {glyph === "ai" && (
        <g>
          <ellipse cx="160" cy="92" rx="86" ry="30" fill="none" stroke={accent} strokeOpacity="0.28" transform="rotate(-14 160 92)" />
          <ellipse cx="160" cy="92" rx="66" ry="24" fill="none" stroke={accent} strokeOpacity="0.22" transform="rotate(24 160 92)" />
          <circle cx="160" cy="92" r="34" fill={`url(#${soft})`} />
          <circle cx="160" cy="92" r="19" fill="none" stroke={accent} strokeOpacity="0.8" strokeWidth="1.3" />
          <circle cx="160" cy="92" r="11" fill="#122a4a" stroke={accent} strokeOpacity="0.5" />
          <circle cx="160" cy="92" r="4.5" fill={accent} />
          {[
            [72, 108],
            [98, 58],
            [140, 46],
            [194, 44],
            [232, 66],
            [248, 106],
            [214, 132],
            [122, 136],
          ].map(([x, y], i) => (
            <g key={i}>
              <line x1="160" y1="92" x2={x} y2={y} stroke={accent} strokeOpacity="0.16" />
              <circle cx={x} cy={y} r={i === 3 || i === 5 ? 4.6 : 3.4} fill={i === 3 || i === 5 ? "#ffb056" : accent} fillOpacity={i === 3 || i === 5 ? 0.95 : 0.7} />
              {(i === 3 || i === 5) && <circle cx={x} cy={y} r="9" fill="none" stroke={i === 3 ? "#ffb056" : accent} strokeOpacity="0.4" />}
            </g>
          ))}
        </g>
      )}

      {glyph === "portfolio" && (
        <g>
          <ellipse cx="160" cy="94" rx="88" ry="42" fill="none" stroke="#ffffff" strokeOpacity="0.12" strokeDasharray="2 5" />
          <ellipse cx="160" cy="94" rx="62" ry="58" fill="none" stroke={accent} strokeOpacity="0.2" />
          <circle cx="160" cy="94" r="34" fill={`url(#${sphere})`} stroke={accent} strokeOpacity="0.5" />
          <g clipPath={`url(#${clip})`}>
            <ellipse cx="160" cy="72" rx="46" ry="12" fill={accent} fillOpacity="0.55" transform="rotate(-12 160 72)" />
            <ellipse cx="160" cy="104" rx="46" ry="10" fill="#ffb056" fillOpacity="0.5" transform="rotate(-4 160 104)" />
            <ellipse cx="160" cy="128" rx="40" ry="10" fill="#6aa8e8" fillOpacity="0.42" />
          </g>
          <circle cx="160" cy="94" r="34" fill="none" stroke="#ffffff" strokeOpacity="0.18" />
          {[
            [86, 66, 10, accent],
            [242, 60, 9, "#ffb056"],
            [228, 128, 12, "#6aa8e8"],
            [98, 132, 8.5, "#8ea4ba"],
          ].map(([x, y, r, c], i) => (
            <g key={i}>
              <line x1="160" y1="94" x2={(x as number) + 8} y2={y as number} stroke={c as string} strokeOpacity="0.25" />
              <circle cx={x as number} cy={y as number} r={r as number} fill={(c as string) + "2b"} stroke={c as string} strokeOpacity="0.85" strokeWidth="1.3" />
              <circle cx={(x as number) - 2.4} cy={(y as number) - 2.6} r={(r as number) * 0.3} fill="#ffffff" fillOpacity="0.22" />
            </g>
          ))}
        </g>
      )}

      {glyph === "orb" && (
        <g>
          <circle cx="160" cy="92" r="58" fill="none" stroke={accent} strokeOpacity="0.16" strokeDasharray="2 6" />
          <circle cx="160" cy="92" r="46" fill="#0a1728" stroke={accent} strokeOpacity="0.4" />
          <g clipPath={`url(#${clip})`}>
            <rect x="110" y="40" width="100" height="28" fill={accent} fillOpacity="0.72" />
            <rect x="110" y="68" width="100" height="22" fill="#ffb056" fillOpacity="0.6" />
            <rect x="110" y="90" width="100" height="20" fill="#6aa8e8" fillOpacity="0.55" />
            <rect x="110" y="110" width="100" height="30" fill="#8ea4ba" fillOpacity="0.35" />
            <ellipse cx="142" cy="66" rx="16" ry="9" fill="#ffffff" fillOpacity="0.14" transform="rotate(-26 142 66)" />
          </g>
          <circle cx="160" cy="92" r="46" fill="none" stroke="#ffffff" strokeOpacity="0.16" />
          <ellipse cx="160" cy="92" rx="66" ry="16" fill="none" stroke={accent} strokeOpacity="0.35" transform="rotate(-16 160 92)" />
          <circle cx="216" cy="74" r="2.6" fill={accent} />
        </g>
      )}

      {glyph === "ring" && (
        <g>
          <ellipse cx="160" cy="122" rx="84" ry="24" fill="none" stroke="#ffffff" strokeOpacity="0.16" />
          <ellipse cx="160" cy="122" rx="84" ry="24" fill={accent} fillOpacity="0.04" />
          {(() => {
            const bars = 10;
            const colors = [accent, "#ffb056", "#6aa8e8", "#b8f24a", "#8ea4ba"];
            const items = Array.from({ length: bars }, (_, i) => {
              const ang = (i / bars) * Math.PI * 2;
              return {
                x: 160 + Math.cos(ang) * 82,
                base: 122 + Math.sin(ang) * 24,
                h: 16 + ((i * 7) % 5) * 8 + (i % 3) * 6,
                depth: Math.sin(ang),
                color: colors[i % colors.length],
              };
            }).sort((a, b) => a.depth - b.depth);
            return items.map((b, i) => (
              <g key={i} opacity={b.depth < 0 ? 0.55 : 1}>
                <rect x={b.x - 6} y={b.base - b.h} width="12" height={b.h} rx="2" fill={b.color} fillOpacity="0.78" />
                <rect x={b.x - 6} y={b.base - b.h} width="4" height={b.h} rx="1" fill="#ffffff" fillOpacity="0.16" />
                <ellipse cx={b.x} cy={b.base - b.h} rx="6" ry="2.2" fill={b.color} />
              </g>
            ));
          })()}
          <circle cx="160" cy="122" r="3" fill="#ffffff" fillOpacity="0.5" />
        </g>
      )}

      {glyph === "strip" && (
        <g>
          <line x1="34" y1="132" x2="292" y2="132" stroke="#ffffff" strokeOpacity="0.2" />
          <line x1="34" y1="52" x2="34" y2="132" stroke="#ffffff" strokeOpacity="0.14" />
          {[60, 80, 100, 120].map((y) => (
            <line key={y} x1="30" y1={y} x2="34" y2={y} stroke="#ffffff" strokeOpacity="0.3" />
          ))}
          <path d="M 34 128 C 66 102, 86 124, 118 94 S 172 54, 204 98 S 256 88, 290 116 L 290 132 L 34 132 Z" fill={`url(#${terrain})`} />
          <path d="M 34 128 C 66 102, 86 124, 118 94 S 172 54, 204 98 S 256 88, 290 116" fill="none" stroke={accent} strokeWidth="1.8" />
          <path d="M 34 136 C 64 118, 92 132, 122 114 S 180 92, 212 112 S 262 108, 290 124" fill="none" stroke={accent} strokeOpacity="0.35" strokeWidth="1.1" />
          <g fill="none" stroke="#ffffff" strokeOpacity="0.1">
            {[62, 92, 122, 152, 182, 212, 242, 272].map((x) => (
              <line key={x} x1={x} y1="132" x2={x} y2={70 + ((x * 5) % 18)} />
            ))}
          </g>
          <circle cx="168" cy="70" r="3" fill={accent} />
          <circle cx="168" cy="70" r="8" fill="none" stroke={accent} strokeOpacity="0.35" />
        </g>
      )}

      {glyph === "pulse" && (
        <g>
          <circle cx="160" cy="92" r="28" fill="none" stroke={accent} strokeOpacity="0.28" strokeDasharray="2 5" />
          <circle cx="160" cy="92" r="16" fill={`url(#${soft})`} stroke={accent} strokeOpacity="0.75" strokeWidth="1.3" />
          <circle cx="160" cy="92" r="5.5" fill={accent} />
          <circle cx="160" cy="92" r="58" fill="none" stroke="#ffffff" strokeOpacity="0.1" />
          {Array.from({ length: 8 }, (_, i) => {
            const ang = (i / 8) * Math.PI * 2 - Math.PI / 2;
            const x = 160 + Math.cos(ang) * 58;
            const y = 92 + Math.sin(ang) * 58;
            const lit = i === 1 || i === 5;
            return (
              <g key={i}>
                <line x1="160" y1="92" x2={x} y2={y} stroke={lit ? accent : "#ffffff"} strokeOpacity={lit ? 0.45 : 0.1} />
                <circle cx={x} cy={y} r={lit ? 5.5 : 3.8} fill={lit ? "#ffb056" : "#132538"} stroke={lit ? "#ffb056" : accent} strokeOpacity={lit ? 0.95 : 0.55} />
                {lit && <circle cx={x} cy={y} r="10" fill="none" stroke="#ffb056" strokeOpacity="0.35" />}
              </g>
            );
          })}
        </g>
      )}
    </svg>
  );
}

export default VizGlyphArt;
