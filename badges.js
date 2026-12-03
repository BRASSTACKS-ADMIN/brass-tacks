// What the small badges on each Compare result mean. One copy, shown in Help, in Filters and above the results.
const row = (cls, b, text) => `<div class="bl-row"><span class="bdg ${cls}">${b}</span><span>${text}</span></div>`;
export const BADGE_LEGEND_HTML = `<div class="bdg-legend">
  <h4>California</h4>
  ${row('ok', 'CA ✓', 'Ships ammo to California (to an FFL / ammo vendor, or to you with FFL03 + COE)')}
  ${row('no', 'CA ✕', 'Reported not to ship ammo to California')}
  ${row('unk', 'CA ?', 'Not confirmed. Check with the dealer')}
  <h4>FFL03 + COE</h4>
  ${row('mid', '03+COE', 'Ships to your door if you have an FFL03 + COE (paperwork needed)')}
  ${row('ok', 'No FFL', 'Ships without an FFL03')}
  ${row('no', '03 ✕', 'Reported not to ship to FFL03 holders')}
  ${row('unk', '03 ?', 'Unknown')}
  <h4>Sales tax</h4>
  ${row('mid', 'Tax 9.25%', 'Charges tax; included in the total')}
  ${row('mid', 'Tax', 'Charges tax; set your rate in Settings to include it')}
  ${row('ok', 'No tax', 'No tax at checkout')}
  ${row('unk', 'Tax ?', 'Unknown')}
  ${row('mid', 'CA 11%', 'California’s 11% ammo excise tax added (turned on in Settings)')}
  <h4>Shipping (for one box)</h4>
  ${row('ok', 'Free ship', 'Free shipping')}
  ${row('mid', 'Ship $9.95', 'Shipping cost, included in the total')}
  ${row('unk', 'Ship ?', 'Unknown, so not included in the total')}
  <p class="muted">Green = good · amber = costs extra or needs paperwork · red = no · grey = unknown. Tap a badge on any result to see what it means.</p>
</div>`;
