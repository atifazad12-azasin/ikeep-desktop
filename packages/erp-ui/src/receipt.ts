// 80mm thermal receipt via the system print dialog (works with any installed Windows printer).
export interface ReceiptSale {
  number: string; date: string; customerName: string;
  lines: { name: string; qty: number; rate: number }[];
  subTotal: number; tax: number; total: number;
}

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));
const money = (n: number) => Number(n).toFixed(2);

export function receiptHtml(s: ReceiptSale, shop: string): string {
  const rows = s.lines
    .map((l) => `<tr><td colspan="3">${esc(l.name)}</td></tr><tr><td>${l.qty} x ${money(l.rate)}</td><td></td><td class="r">${money(l.qty * l.rate)}</td></tr>`)
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
@page{size:80mm auto;margin:2mm}
body{width:72mm;margin:0;font:12px/1.35 "Consolas","Courier New",monospace;color:#000}
h1{font-size:15px;text-align:center;margin:0 0 4px}
.c{text-align:center}.r{text-align:right}
table{width:100%;border-collapse:collapse}
hr{border:0;border-top:1px dashed #000;margin:4px 0}
</style></head><body>
<h1>${esc(shop)}</h1>
<div class="c">${esc(s.number)}<br>${esc(String(s.date).slice(0, 16).replace("T", " "))}</div>
<div>Customer: ${esc(s.customerName)}</div><hr>
<table>${rows}</table><hr>
<table>
<tr><td>Sub total</td><td class="r">${money(s.subTotal)}</td></tr>
${s.tax ? `<tr><td>Tax</td><td class="r">${money(s.tax)}</td></tr>` : ""}
<tr><td><b>TOTAL</b></td><td class="r"><b>${money(s.total)}</b></td></tr>
</table><hr><div class="c">Shukriya!</div>
</body></html>`;
}

export function printReceipt(s: ReceiptSale, shop: string): void {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  f.srcdoc = receiptHtml(s, shop);
  f.onload = () => {
    const w = f.contentWindow!;
    w.onafterprint = () => f.remove();
    w.focus();
    w.print();
    setTimeout(() => f.remove(), 60_000);
  };
  document.body.appendChild(f);
}
