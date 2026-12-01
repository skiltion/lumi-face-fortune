import fs from 'node:fs/promises';
import { createFortune } from './fortune_example.mjs';

const data = JSON.parse(await fs.readFile(new URL('./fortune_dataset.json', import.meta.url), 'utf8'));
const expectedNames = ['학업운', '재물운', '친구운', '연애운', '행운지수'];
if (data.categories.map((c) => c.name).join('|') !== expectedNames.join('|')) {
  throw new Error('필수 운세 카테고리가 예상과 다릅니다.');
}
if (data.fortunes.length !== 250 || data.lucky_colors.length !== 15 || data.lucky_numbers.length !== 10 || data.lucky_items.length !== 30 || data.characters.length !== 20) {
  throw new Error('제공 데이터셋의 항목 수가 예상과 다릅니다.');
}
for (let i = 0; i < 1000; i += 1) {
  const result = createFortune(data);
  if (result.results.length !== 5) throw new Error('운세 항목 수 오류');
  for (let index = 0; index < result.results.length; index += 1) {
    const entry = result.results[index];
    if (entry.score < 60 || entry.score > 100) throw new Error('점수 범위 오류');
    const category = data.categories[index];
    const match = data.fortunes.some((item) => item.category === category.id && item.min_score <= entry.score && entry.score <= item.max_score && item.band === entry.band && item.message === entry.message);
    if (!match) throw new Error(`${entry.category} 구간 문장 매칭 오류`);
  }
}
console.log('✅ Dataset + fortune generator validation passed (1,000 randomized runs).');
