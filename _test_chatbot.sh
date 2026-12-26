#!/bin/sh
# チャットボットの動作確認: sh _test_chatbot.sh （knowledge.json を編集したら実行する）
cd "$(dirname "$0")" && node - <<'JS'
const fs = require('fs'), { createEngine } = require(process.cwd() + '/chatbot.js');
// [質問, 期待するid, 直前の話題(任意)]。 '-' は「答えられない」が正解
const T = {
'knowledge.json': [['月額サポートはいくらですか','support'],['支援したい','support'],['学校で講演してほしい','lecture'],['講演っていくらかかりますか？','lecture_price'],['料金は？','price'],['料金は？','lecture_price','booking'],['いくら？','support','support'],['GPSアートって何？','art'],['GPSアートとは','art'],['何カ国で走った？','countries'],['マンガどこで読めるの','manga'],['問い合わせ先は？','contact'],['退会方法は？','cancel'],['返金できますか','refund'],['今日の天気は？','-'],['おすすめのラーメン屋は','-'],['クレカ使えますか？ カード払いしたい','payment'],['ごみ拾いのイベントに興味がある','plogging'],['車椅子でも参加できますか','walkrun'],['一緒に走りたい','join'],['イベントに参加したい','join'],['何歳ですか','profile'],['志水さんって誰？','profile'],['先生だったの？','first'],['テレビ出てた？','media'],['取材したいです','media_request'],['オンラインでもできる？','area'],['沖縄でも来てくれますか','area'],['何人から依頼できる？','capacity'],['来月でも間に合う？','leadtime'],['企業としてスポンサーになりたい','sponsor'],['交流会はいつ？','premium'],['台湾で何したの','taiwan'],['アルパカの絵について','peru'],['インスタある？','sns'],['ＧＰＳアートのやり方','howto'],['こんにちは','hello'],['ありがとう！','thanks'],['イレブンランって何','project'],['限定記事はどこで読める？','articles'],['作品を見たい','works'],['イベントを開催してほしい','request'],['イベントの費用','lecture_price']],
'en/knowledge.json': [['How can I support him?','support'],['How much does it cost?','price'],['how much?','support','support'],['how much is a lecture','lecture_price'],['What is GPS art?','art'],['Can I book a lecture?','lecture'],['What is the weather today?','-'],['is the manga free','manga'],['cancel my membership','cancel'],['who is naoki','profile'],['was he a teacher?','first'],['Has he been on TV','media'],['what happened in peru','peru'],['do you have instagram','sns'],['how many countries','countries'],['how to conctact you','contact'],['can kids participate','walkrun'],['hi','hello'],['best pizza recipe','-'],['which app do you use','howto'],['when is the next event','join'],['refund please','refund']],
'es/knowledge.json': [['¿Cómo puedo apoyar?','support'],['¿Cuánto cuesta?','price'],['cuanto cuesta una charla','lecture_price'],['¿Qué es el arte GPS?','art'],['¿Qué tiempo hace hoy?','-'],['quiero leer el comic','manga'],['¿puedo cancelar?','cancel'],['¿quién es Naoki?','profile'],['¿viene a mi país?','area'],['que hizo en peru','peru'],['¿en qué países ha corrido?','countries'],['quiero participar','join'],['¿tiene instagram?','sns'],['hola','hello'],['receta de pizza','-'],['¿era maestro?','first'],['email de contacto','contact']]
};
let bad = 0;
const ng = m => { bad++; console.log('NG ' + m); };
let ids;
for (const f in T) {
  const d = JSON.parse(fs.readFileSync(f, 'utf8')), en = createEngine(d);
  const mine = d.entries.map(e => e.id).join();
  if (ids && ids !== mine) ng(f + ' の項目が日本語版と揃っていない');
  ids = ids || mine;
  for (const id of [...d.settings.menu, ...d.entries.flatMap(e => e.next || [])]) if (!en.byId[id]?.chip) ng(f + ' 選択肢のidがない: ' + id);
  for (const l of [...d.settings.fallback_links, ...d.entries.flatMap(e => e.links || [])]) if (l.url[0] === '/' && !fs.existsSync('.' + l.url)) ng(f + ' リンク先がない: ' + l.url);
  for (const e of d.entries) for (const q of [e.chip, ...e.questions].filter(Boolean)) T[f].push([q, e.id]);
  for (const [q, want, topic] of T[f]) {
    const r = en.reply(q, topic), got = r.type === 'answer' ? r.entry.id : '-';
    if (got !== want) ng(`${f}「${q}」 期待=${want} 結果=${got} ` + en.rank(q, topic).slice(0, 3).map(x => x.entry.id + ':' + x.score.toFixed(1)).join(' '));
  }
  console.log(f, T[f].length + '問');
}
console.log(bad ? `失敗 ${bad}件` : 'すべてOK');
process.exit(bad ? 1 : 0);
JS
