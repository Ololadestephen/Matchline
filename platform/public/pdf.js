// A4 in points. Reuse one 216 dpi canvas, retaining only the encoded pages.
const width = 595, height = 842, scale = 3;
const left = 40, right = width - left, bottom = height - 66;
const ink = '#102f43', slate = '#415f73', mist = '#e8f3f9';

// Each page paints its own JPEG with the same full-page drawing command.
// No invoice strings, image metadata or links go into the PDF syntax.
function assemble(pages) {
  const parts = [new Blob(['%PDF-1.4\n%ÿÿÿÿ\n'])];
  let offset = parts[0].size;
  const entries = ['0000000000 65535 f \n'];
  function object(...content) {
    const blob = new Blob([`${entries.length} 0 obj\n`, ...content, '\nendobj\n']);
    entries.push(`${String(offset).padStart(10, '0')} 00000 n \n`);
    parts.push(blob);
    offset += blob.size;
  }
  object('<< /Type /Catalog /Pages 2 0 R >>');
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(' ');
  object(`<< /Type /Pages /Count ${pages.length} /Kids [${kids}] /MediaBox [0 0 ${width} ${height}] >>`);
  const draw = `q ${width} 0 0 ${height} 0 0 cm /PageImage Do Q`;
  object(`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
  for (const page of pages) {
    object(`<< /Type /Page /Parent 2 0 R /Contents 3 0 R
      /Resources << /XObject << /PageImage ${entries.length + 1} 0 R >> >> >>`);
    object(`<< /Type /XObject /Subtype /Image /Width ${width * scale} /Height ${height * scale}
      /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.size} >>\nstream\n`,
      page, '\nendstream');
  }
  parts.push(`xref\n0 ${entries.length}\n`, ...entries,
    `trailer\n<< /Size ${entries.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

export async function downloadPDF(bill, { money, number, units }) {
  const profile = bill.profile ?? {}, extras = bill.extras ?? {};
  const draft = bill.status === 'Draft' || !bill.issued;
  const reference = number(bill);
  const amount = value => money(value, bill.asset);
  const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' });
  const logo = new Image();
  if (/^data:image\/(png|jpeg);base64,/.test(profile.logo)) {
    logo.src = profile.logo;
    await logo.decode().catch(() => {}); // A damaged logo needn't block the invoice.
  }
  await Promise.allSettled(['400 11px Plex', '600 11px Plex', '600 30px Afacad']
    .map(font => document.fonts.load(font)));
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const pages = [];
  let y;
  function box(x, top, w, h, color, radius = 0) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(x, top, w, h, radius);
    ctx.fill();
  }
  const rule = top => box(left, top, right - left, 0.7, '#d9e6ed');
  const font = (size, weight) => `${weight} ${size}px ${size > 16 ? 'Afacad' : 'Plex'}, sans-serif`;
  function text(value, x, baseline, size = 11, weight = 400, color = ink, max = right - left, align = 'left') {
    ctx.font = font(size, weight);
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(value, x, baseline, max);
  }
  const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  function wrap(value, max, size = 11, weight = 400) {
    ctx.font = font(size, weight);
    const fits = line => ctx.measureText(line).width <= max;
    const lines = [];
    for (const paragraph of value.split(/\n+/)) {
      let line = '';
      for (const word of paragraph.trim().split(/\s+/)) {
        if (line && !fits(`${line} ${word}`)) {
          lines.push(line);
          line = '';
        }
        if (fits(word)) {
          line = line ? `${line} ${word}` : word;
        } else {
          for (const { segment } of graphemes.segment(word)) {
            if (line && !fits(line + segment)) {
              lines.push(line);
              line = '';
            }
            line += segment;
          }
        }
      }
      if (line) lines.push(line);
    }
    return lines;
  }

  async function savePage() {
    const page = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (!page) throw Error('Could not prepare the PDF. Try printing the invoice instead.');
    pages.push(page);
  }
  async function newPage() {
    if (y) await savePage();
    box(0, 0, width, height, '#fff');
    box(0, 0, width, 6, '#a5ccdf');
    let title = left;
    if (logo.naturalWidth) {
      const ratio = 48 / Math.max(logo.naturalWidth, logo.naturalHeight);
      const w = logo.naturalWidth * ratio, h = logo.naturalHeight * ratio;
      ctx.drawImage(logo, left + (48 - w) / 2, 57 - h / 2, w, h);
      title += 60;
    }
    text(draft ? 'Draft invoice' : 'Invoice', title, 56, 30, 600);
    text(reference, title, 77, 12, 600, slate, 230);
    box(330, 43, 90, 26, draft ? '#fff1d8' : mist, 13);
    text(draft ? 'Not issued' : bill.status, 375, 60, 10, 600, draft ? '#854111' : ink, 74, 'center');
    if (!draft) text(`Issued  ${date.format(new Date(bill.issued))}`, right, 53, 10, 400, slate, 126, 'right');
    text(`Due  ${date.format(new Date(bill.dueDate))}`, right, draft ? 60 : 72, 11, 600, ink, 126, 'right');
    rule(96);
    rule(794);
    text('Matchline', left, 814, 11, 600);
    text('Stellar testnet only. Do not send real funds.', left + 68, 814, 10, 400, slate);
    text(`Page ${pages.length + 1}`, right, 814, 10, 600, slate, 80, 'right');
    y = 119;
  }

  await newPage();
  const columns = [
    ['FROM', profile.name, profile.address, profile.country, profile.email],
    ['BILL TO', bill.customer, extras.billingAddress],
  ].map(([label, name, ...details]) => [
    [label, 9, 600, slate],
    ...wrap(name || '', 240, 12, 600).map(line => [line, 12, 600, ink]),
    ...wrap(details.filter(Boolean).join('\n'), 240, 10).map(line => [line, 10, 400, slate]),
  ]);
  for (let i = 0; i < Math.max(...columns.map(col => col.length)); i++) {
    if (y > bottom) await newPage();
    columns.forEach((column, index) => {
      if (column[i]) {
        const [line, ...style] = column[i];
        text(line, left + index * 275, y, ...style, 240);
      }
    });
    y += 16;
  }
  y += 10;

  const totals = [];
  if (extras.subtotalStroops) {
    totals.push(['Subtotal', amount(extras.subtotalStroops)]);
    if (extras.discount && extras.discount !== '0') {
      totals.push([`Discount (${extras.discount}%)`, `−${amount(extras.discountStroops)}`]);
    }
    if (extras.tax && extras.tax !== '0') totals.push([`Tax (${extras.tax}%)`, amount(extras.taxStroops)]);
  }
  if (!draft) {
    totals.push(['Invoice total', amount(bill.dueStroops)], ['Received', amount(bill.receivedStroops)]);
    if (bill.overpaidStroops && bill.overpaidStroops !== '0') totals.push(['Overpaid by', amount(bill.overpaidStroops)]);
  }
  // Keep the last item with its totals and short notes instead of orphaning them.
  const notes = [['Payment terms', extras.terms], ['Note', bill.note]]
    .filter(([, value]) => value).map(([label, value]) => [label, wrap(value, right - left)]);
  const notesHeight = notes.reduce((h, [, lines]) => h + 28 + lines.length * 16, 0);
  const totalsHeight = totals.length * 20 + 62 + Math.min(notesHeight, 140);
  for (const [i, item] of bill.items.entries()) {
    const lines = wrap(item.description, 310);
    const rowHeight = lines.length * 15 + 34;
    const reserve = i === bill.items.length - 1 ? totalsHeight : 0;
    const pageBreak = y + rowHeight + reserve + (i ? 0 : 28) > bottom;
    if (pageBreak) await newPage();
    if (!i || pageBreak) {
      box(left, y, right - left, 28, mist, 6);
      text('Description', left + 12, y + 18, 10, 600);
      text('Amount', right - 12, y + 18, 10, 600, ink, 170, 'right');
      y += 28;
    }
    const price = units(item.price);
    text(amount(price * BigInt(item.quantity)), right - 12, y + 20, 11, 600, ink, 170, 'right');
    for (const line of lines) {
      text(line, left + 12, y + 20, 11, 400, ink, 310);
      y += 15;
    }
    text(`${item.quantity} × ${amount(price)}`, left + 12, y + 20, 10, 400, slate);
    y += 34;
    rule(y);
  }
  y += 22;
  for (const [label, value] of totals) {
    text(label, 222, y, 10, 400, slate);
    text(value, right - 12, y, 10, 600, ink, 190, 'right');
    y += 20;
  }
  box(210, y - 6, right - 210, 38, ink, 8);
  text(draft ? 'Draft total' : 'Outstanding', 222, y + 18, 12, 600, '#fff');
  text(amount(draft ? bill.dueStroops : bill.outstandingStroops), right - 12, y + 18, 14, 600, '#fff', 220, 'right');
  y += 60;
  for (const [label, lines] of notes) {
    if (y + Math.min(lines.length, 8) * 16 > bottom) await newPage();
    text(label, left, y, 11, 600);
    for (const line of lines) {
      y += 16;
      if (y > bottom) await newPage();
      text(line, left, y, 11, 400, slate);
    }
    y += 28;
  }
  await savePage();
  const link = document.createElement('a');
  link.href = URL.createObjectURL(assemble(pages));
  link.download = `${reference}${draft ? '-draft' : ''}.pdf`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}
