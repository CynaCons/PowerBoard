/**
 * Builds the GitHub Pages live demo: dist-app/PowerBoard.html with the sample
 * "Pulse" board (site/demo-board.json) embedded, written to OUTPUT.
 *
 *   npm run build:app
 *   node scripts/build-pages-demo.mjs dist-app/PowerBoard.html site/demo-board.json _site/index.html
 *
 * The sample board was written on one day. A small script shifts its clock at
 * load so the latest change reads as a minute or two ago, and removes itself
 * first: a Ctrl+S writes the live page, and a saved board keeps its times.
 */
import fs from 'node:fs';
import path from 'node:path';

const [templatePath, dataPath, outputPath] = process.argv.slice(2);
if (!templatePath || !dataPath || !outputPath) {
  throw new Error('Usage: node build-pages-demo.mjs TEMPLATE DATA OUTPUT');
}

const template = fs.readFileSync(templatePath, 'utf8');
const file = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
const safeJson = JSON.stringify(file, null, 2).replace(/</g, '\\u003c');
const clock = `<script>(function () {
  if (document.currentScript) document.currentScript.remove();
  // The demo opens in Lanes on a first visit: one column per agent with its
  // trail. A view the visitor picked later is kept.
  try { if (!localStorage.getItem('powerboard-board-view')) localStorage.setItem('powerboard-board-view', 'lanes'); } catch (e) { /* storage off */ }
  var tag = document.getElementById('powerboard-data');
  try {
    var f = JSON.parse(tag.textContent);
    var latest = 0;
    f.boards.forEach(function (b) { b.board.events.forEach(function (e) { latest = Math.max(latest, e.at); }); });
    if (!latest) return;
    var shift = Date.now() - 90000 - latest;
    var move = function (o, k) { if (typeof o[k] === 'number') o[k] += shift; };
    f.boards.forEach(function (b) {
      b.board.events.forEach(function (e) { move(e, 'at'); });
      b.board.cards.forEach(function (c) {
        move(c, 'createdAt'); move(c, 'updatedAt'); move(c, 'archivedAt');
        (c.notes || []).forEach(function (n) { move(n, 'at'); });
      });
    });
    tag.textContent = JSON.stringify(f);
  } catch (e) { /* the board opens with its written times */ }
})();</script>`;
const data = `<script id="powerboard-data" type="application/json">\n${safeJson}\n</script>\n${clock}`;
const existing = /<script id="powerboard-data"[^>]*>[\s\S]*?<\/script>/;
const output = existing.test(template)
  ? template.replace(existing, () => data)
  : template.replace('</head>', () => `${data}\n</head>`);

fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, output);
console.log(`wrote ${outputPath} (${(output.length / 1024).toFixed(0)} KB)`);
