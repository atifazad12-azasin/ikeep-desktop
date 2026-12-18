// iKeep mark (white), same artwork as the web app's ikeep-logo-icon-white.svg
const LINES: [number, number, number, number, number][] = [
  [300, 80, 110, 380, 9], [300, 80, 365, 250, 9], [110, 380, 250, 485, 9], [110, 380, 365, 250, 9], [110, 380, 600, 505, 8],
  [250, 485, 365, 250, 9], [250, 485, 600, 505, 9], [365, 250, 590, 90, 9], [365, 250, 610, 335, 9], [365, 250, 600, 505, 9],
  [590, 90, 740, 200, 8], [590, 90, 610, 335, 9], [740, 200, 610, 335, 8], [610, 335, 600, 505, 9],
];
const DOTS: [number, number, number][] = [[300, 80, 46], [110, 380, 56], [250, 485, 45], [365, 250, 49], [590, 90, 66], [740, 200, 33], [610, 335, 27], [600, 505, 70]];

export default function Logo({ size = 30 }: { size?: number }) {
  return (
    <svg viewBox="0 0 800 620" width={size} height={size * 0.775} aria-label="iKeep">
      {LINES.map(([x1, y1, x2, y2, w], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="#fff" strokeWidth={w} strokeLinecap="round" />)}
      {DOTS.map(([cx, cy, r], i) => <circle key={i} cx={cx} cy={cy} r={r} fill="#fff" />)}
    </svg>
  );
}
