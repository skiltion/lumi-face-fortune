/**
 * Provided example fortune generator.
 * Fortune values are deliberately randomized and are never derived from face landmarks.
 */
export function createFortune(data) {
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const results = data.categories.map(category => {
    const score = 60 + Math.floor(Math.random() * 41);
    const matches = data.fortunes.filter(item =>
      item.category === category.id && item.min_score <= score && score <= item.max_score);
    if (!matches.length) throw new Error(`${category.name} 데이터 구간을 찾을 수 없습니다.`);
    const chosen = pick(matches);
    return { category: category.name, score, band: chosen.band, message: chosen.message };
  });
  return {
    results,
    color: pick(data.lucky_colors),
    number: pick(data.lucky_numbers),
    item: pick(data.lucky_items),
    character: pick(data.characters),
    notice: data.notice
  };
}
