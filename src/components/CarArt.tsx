function Wheel({ x, y, r }: { x: number; y: number; r: number }) {
  return (
    <>
      <circle cx={x} cy={y} r={r} fill="#1D1D1F" />
      <circle cx={x} cy={y} r={r * 0.64} fill="none" stroke="#FFFFFF" strokeWidth="3" />
      <circle cx={x} cy={y} r={r * 0.24} fill="#FFFFFF" />
    </>
  );
}

const BODY = "#1D1D1F";
const GLASS = "rgba(255,255,255,0.24)";
const Shadow = ({ rx = 136 }: { rx?: number }) => <ellipse cx="150" cy="100" rx={rx} ry="6" fill="rgba(0,0,0,0.18)" />;

// Brand silhouettes used when a lot has no photos yet: one for every kind of vehicle.
export function CarArt({ type = "car", flip = false, style }: { type?: string; flip?: boolean; style?: React.CSSProperties }) {
  return (
    <svg className={"car" + (flip ? " flip" : "")} viewBox="0 0 300 110" aria-hidden="true" style={style}>
      {type === "truck" ? (
        <>
          <ellipse cx="150" cy="101" rx="140" ry="6" fill="rgba(0,0,0,0.18)" />
          <path d="M20 34C20 30 24 26 30 26L80 26C88 26 94 32 94 40L94 88L20 88Z" fill={BODY} />
          <path d="M30 34L80 34L85 56L30 56Z" fill={GLASS} />
          <path d="M100 40L288 40L288 80L100 80Z" fill={BODY} />
          <path d="M96 86L292 86" stroke={BODY} strokeWidth="5" />
          <Wheel x={58} y={88} r={15} /><Wheel x={224} y={88} r={15} /><Wheel x={260} y={88} r={15} />
        </>
      ) : type === "ute" ? (
        <>
          <ellipse cx="152" cy="99" rx="136" ry="6" fill="rgba(0,0,0,0.18)" />
          <path d="M18 78C18 66 24 60 40 57L80 52C96 36 112 26 134 24L162 24C174 24 180 30 182 40L184 50L286 50L286 82L18 82Z" fill={BODY} />
          <path d="M98 50C110 38 122 32 136 31L166 31L170 50Z" fill={GLASS} />
          <path d="M190 50L190 44L286 44L286 50" fill="none" stroke={BODY} strokeWidth="3" />
          <Wheel x={72} y={82} r={17} /><Wheel x={236} y={82} r={17} />
        </>
      ) : type === "van" ? (
        <>
          <Shadow />
          <path d="M18 82L18 66C18 60 22 56 28 54L58 46L80 22C84 18 88 16 96 16L272 16C280 16 286 22 286 30L286 82Z" fill={BODY} />
          <path d="M66 46L86 24L110 24L110 46Z" fill={GLASS} /><path d="M118 24L160 24L160 46L118 46Z" fill={GLASS} />
          <path d="M168 20L168 80" stroke={GLASS} strokeWidth="2" />
          <Wheel x={70} y={82} r={17} /><Wheel x={238} y={82} r={17} />
        </>
      ) : type === "bus" ? (
        <>
          <Shadow rx={142} />
          <path d="M12 84L12 26C12 18 18 14 26 14L276 14C284 14 290 20 290 28L290 84Z" fill={BODY} />
          {[30, 74, 118, 162, 206].map((x) => <rect key={x} x={x} y="24" width="36" height="24" rx="4" fill={GLASS} />)}
          <path d="M250 24L276 24C280 24 282 27 282 31L282 48L250 48Z" fill={GLASS} />
          <rect x="250" y="54" width="20" height="28" rx="3" fill={GLASS} />
          <Wheel x={66} y={86} r={15} /><Wheel x={232} y={86} r={15} />
        </>
      ) : type === "bike" ? (
        <>
          <ellipse cx="150" cy="101" rx="118" ry="5" fill="rgba(0,0,0,0.18)" />
          <path d="M72 76L128 70" stroke={BODY} strokeWidth="9" strokeLinecap="round" />
          <path d="M214 30L232 76" stroke={BODY} strokeWidth="8" strokeLinecap="round" />
          <path d="M204 26L224 20" stroke={BODY} strokeWidth="6" strokeLinecap="round" />
          <path d="M118 46C126 32 164 28 184 36L196 46L170 56L124 58Z" fill={BODY} />
          <path d="M84 44L128 40L124 54L90 56Z" fill={BODY} />
          <path d="M126 58L176 56L170 80L134 80Z" fill={BODY} />
          <path d="M136 30C150 26 168 26 180 32" fill="none" stroke={GLASS} strokeWidth="4" strokeLinecap="round" />
          <Wheel x={72} y={76} r={24} /><Wheel x={232} y={76} r={24} />
        </>
      ) : type === "caravan" ? (
        <>
          <Shadow rx={128} />
          <path d="M8 82L46 76" stroke={BODY} strokeWidth="5" strokeLinecap="round" />
          <circle cx="16" cy="90" r="5" fill={BODY} />
          <path d="M46 80L46 30C46 20 54 14 64 14L246 14C266 14 280 30 280 50L280 80Z" fill={BODY} />
          <rect x="66" y="28" width="56" height="26" rx="6" fill={GLASS} /><rect x="196" y="28" width="56" height="26" rx="6" fill={GLASS} />
          <rect x="140" y="28" width="30" height="50" rx="4" fill={GLASS} />
          <Wheel x={170} y={84} r={15} /><Wheel x={204} y={84} r={15} />
        </>
      ) : type === "boat" ? (
        <>
          <ellipse cx="150" cy="102" rx="138" ry="5" fill="rgba(0,0,0,0.14)" />
          <path d="M14 54L288 48L266 84C262 90 256 92 248 92L62 92C46 92 32 80 14 54Z" fill={BODY} />
          <path d="M118 50L142 24L206 24L214 48Z" fill={BODY} />
          <path d="M146 30L184 30L184 44L134 46Z" fill={GLASS} />
          <path d="M6 44L22 44L24 82L14 86Z" fill={BODY} />
          <path d="M40 66L270 62" stroke={GLASS} strokeWidth="3" />
        </>
      ) : type === "trailer" ? (
        <>
          <Shadow rx={124} />
          <path d="M14 82L60 70" stroke={BODY} strokeWidth="6" strokeLinecap="round" />
          <circle cx="16" cy="84" r="5" fill={BODY} />
          <path d="M58 42L278 42L278 76L58 76Z" fill={BODY} />
          <path d="M66 50L270 50" stroke={GLASS} strokeWidth="3" />
          <path d="M150 74C150 60 164 52 178 52C192 52 206 60 206 74" fill="none" stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="3" />
          <Wheel x={178} y={82} r={17} />
        </>
      ) : type === "plane" ? (
        <>
          <ellipse cx="150" cy="101" rx="118" ry="5" fill="rgba(0,0,0,0.16)" />
          <path d="M36 34L36 78" stroke={BODY} strokeWidth="4" strokeLinecap="round" />
          <path d="M42 58C42 50 50 46 62 46L196 44C214 44 228 40 246 30L262 30L268 48C268 56 262 60 254 60L62 66C50 66 42 64 42 58Z" fill={BODY} />
          <circle cx="40" cy="56" r="7" fill={BODY} />
          <path d="M96 36L206 36L206 42L96 42Z" fill={BODY} />
          <path d="M150 42L128 60" stroke={BODY} strokeWidth="3" />
          <path d="M98 49L132 48L130 58L100 59Z" fill={GLASS} />
          <path d="M244 32L262 8L274 8L270 32Z" fill={BODY} />
          <path d="M236 42L284 38L284 44L236 47Z" fill={BODY} />
          <path d="M120 64L120 84M66 64L64 84" stroke={BODY} strokeWidth="4" />
          <Wheel x={120} y={88} r={9} /><Wheel x={64} y={88} r={8} />
        </>
      ) : type === "float" ? (
        <>
          <Shadow rx={124} />
          <path d="M8 84L60 72" stroke={BODY} strokeWidth="6" strokeLinecap="round" />
          <circle cx="12" cy="86" r="5" fill={BODY} />
          <path d="M58 80L58 26C58 16 66 8 80 8L256 8C270 8 282 18 282 32L282 80Z" fill={BODY} />
          <rect x="72" y="18" width="40" height="18" rx="5" fill={GLASS} /><rect x="124" y="18" width="40" height="18" rx="5" fill={GLASS} />
          <path d="M240 14L240 78M262 14L262 78" stroke={GLASS} strokeWidth="2" />
          <Wheel x={168} y={84} r={14} /><Wheel x={202} y={84} r={14} />
        </>
      ) : type === "part" ? (
        <>
          <ellipse cx="150" cy="102" rx="64" ry="5" fill="rgba(0,0,0,0.18)" />
          <circle cx="150" cy="56" r="44" fill={BODY} />
          <circle cx="150" cy="56" r="29" fill="none" stroke="#FFFFFF" strokeWidth="4" />
          {[0, 72, 144, 216, 288].map((a) => (
            <path key={a} d={`M150 56L${150 + 27 * Math.cos((a * Math.PI) / 180)} ${56 + 27 * Math.sin((a * Math.PI) / 180)}`} stroke="#FFFFFF" strokeOpacity="0.7" strokeWidth="5" strokeLinecap="round" />
          ))}
          <circle cx="150" cy="56" r="9" fill="#FFFFFF" />
        </>
      ) : type === "stereo" ? (
        <>
          <ellipse cx="150" cy="100" rx="96" ry="5" fill="rgba(0,0,0,0.18)" />
          <rect x="62" y="18" width="176" height="74" rx="10" fill={BODY} />
          <rect x="78" y="28" width="144" height="46" rx="5" fill={GLASS} />
          <path d="M96 40L136 40M96 50L150 50M96 60L124 60" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="4" strokeLinecap="round" />
          <circle cx="196" cy="51" r="12" fill="none" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="3" />
          {[92, 116, 140, 164, 188].map((x) => <rect key={x} x={x} y="80" width="18" height="5" rx="2.5" fill="#FFFFFF" fillOpacity="0.5" />)}
        </>
      ) : type === "classic" ? (
        <>
          <ellipse cx="152" cy="99" rx="136" ry="6" fill="rgba(0,0,0,0.18)" />
          <path d="M16 80C16 70 24 64 40 62L70 60C82 44 100 32 126 30L176 30C196 30 210 40 222 56L262 60C278 62 286 70 286 80Z" fill={BODY} />
          <path d="M92 56C102 44 114 37 128 37L150 37L150 56Z M158 37L176 37C190 37 200 45 208 56L158 56Z" fill={GLASS} />
          <path d="M14 80L28 80M274 80L290 80" stroke="#FFFFFF" strokeOpacity="0.6" strokeWidth="3" strokeLinecap="round" />
          <Wheel x={78} y={82} r={18} /><Wheel x={226} y={82} r={18} />
        </>
      ) : type === "wreck" ? (
        <>
          <ellipse cx="152" cy="99" rx="136" ry="6" fill="rgba(0,0,0,0.18)" />
          <path d="M22 80L18 70L30 66L24 58L44 56L86 50C104 34 124 24 150 22L186 22C208 23 226 34 242 48L270 54C282 57 286 64 286 74L286 82L22 82Z" fill={BODY} />
          <path d="M100 50C114 38 128 31 150 30L168 30L168 50Z M176 30L186 30C204 31 218 40 230 50L176 50Z" fill={GLASS} />
          <path d="M112 34L126 46L118 50M140 30L134 42" stroke="#FFFFFF" strokeOpacity="0.7" strokeWidth="2" fill="none" />
          <path d="M30 66L46 70L38 76" stroke="#FFFFFF" strokeOpacity="0.5" strokeWidth="2" fill="none" />
          <Wheel x={84} y={84} r={16} /><Wheel x={228} y={82} r={17} />
        </>
      ) : type === "tractor" ? (
        <>
          <Shadow rx={128} />
          <path d="M60 50L170 50L170 76L60 76Z" fill={BODY} />
          <path d="M104 50L104 22" stroke={BODY} strokeWidth="6" strokeLinecap="round" />
          <path d="M166 14L236 14L244 64L166 64Z" fill={BODY} />
          <path d="M176 22L228 22L234 50L176 50Z" fill={GLASS} />
          <path d="M40 72L64 64" stroke={BODY} strokeWidth="5" strokeLinecap="round" />
          <Wheel x={84} y={80} r={18} /><Wheel x={222} y={72} r={28} />
        </>
      ) : (
        <>
          <ellipse cx="152" cy="99" rx="136" ry="6" fill="rgba(0,0,0,0.18)" />
          <path d="M18 78C18 66 24 60 40 57L86 50C104 34 124 24 150 22L186 22C208 23 226 34 242 48L270 54C282 57 286 64 286 74L286 82L18 82Z" fill={BODY} />
          <path d="M100 50C114 38 128 31 150 30L168 30L168 50Z M176 30L186 30C204 31 218 40 230 50L176 50Z" fill={GLASS} />
          <Wheel x={80} y={82} r={17} /><Wheel x={228} y={82} r={17} />
        </>
      )}
    </svg>
  );
}

export function HeartIcon({ on, size = 20 }: { on?: boolean; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={on ? "#FF4F79" : "none"} stroke={on ? "#E0305C" : "#1D1D1F"} strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
    </svg>
  );
}

export function Tick() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#1D1D1F" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12l5 5 9-10" />
    </svg>
  );
}
