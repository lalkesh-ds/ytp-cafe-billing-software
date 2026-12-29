import type { Product } from './types';

export interface SearchableProduct extends Product {
  categoryName?: string;
}

export interface ProductSearchResult {
  product: SearchableProduct;
  score: number;
  matchType: 'exact' | 'all_keywords' | 'partial' | 'alias' | 'fuzzy' | 'category';
  matchedTokens: string[];
}

/**
 * Normalizes text for case-insensitive, punctuation-free search matching.
 */
export function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[()[\]{}\-_/+.,:'"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Lightweight singular/plural & Indian cafe spelling canonicalizer.
 */
export function stemWord(word: string): string {
  if (word.length <= 2) return word;
  // Common Indian cafe phonetic/spelling equivalences
  if (word === 'maggie' || word === 'magi') return 'maggi';
  if (word === 'piri') return 'peri';
  if (word === 'sandwitch' || word === 'sandwhich') return 'sandwich';
  if (word === 'chesse' || word === 'chees' || word === 'cheez') return 'cheese';
  if (word === 'cheesy' || word === 'chezy') return 'cheesy';
  if (word === 'coffe' || word === 'cofee' || word === 'cofi') return 'coffee';
  if (word === 'panner' || word === 'paner') return 'paneer';
  if (word === 'patties' || word === 'patty' || word === 'patti') return 'patty';
  if (word === 'fries' || word === 'frie' || word === 'fry') return 'fry';
  if (word === 'kebabs' || word === 'kabab' || word === 'kebab') return 'kebab';
  if (word === 'chilli' || word === 'chili' || word === 'chilly') return 'chilli';
  if (word === 'mocktails' || word === 'mocktail' || word === 'moktail') return 'mocktail';
  if (word === 'mojitos' || word === 'mojito') return 'mojito';
  if (word === 'momos' || word === 'momo') return 'momo';
  if (word === 'nachos' || word === 'nacho') return 'nacho';
  if (word === 'waffles' || word === 'waffle') return 'waffle';
  if (word === 'brownies' || word === 'brownie') return 'brownie';
  if (word === 'pancakes' || word === 'pancake') return 'pancake';
  if (word === 'noodles' || word === 'noodle' || word === 'nudels') return 'noodle';
  if (word === 'burgers' || word === 'burger' || word === 'burgar') return 'burger';
  if (word === 'pizzas' || word === 'pizza' || word === 'piza') return 'pizza';
  if (word === 'shakes' || word === 'shake') return 'shake';
  if (word === 'wraps' || word === 'wrap') return 'wrap';
  if (word === 'tacos' || word === 'taco') return 'taco';
  if (word === 'soups' || word === 'soup') return 'soup';
  if (word === 'combos' || word === 'combo') return 'combo';
  if (word === 'sundaes' || word === 'sundae') return 'sundae';
  if (word === 'nuggets' || word === 'nugget') return 'nugget';
  if (word === 'rolls' || word === 'roll') return 'roll';
  if (word === 'salads' || word === 'salad') return 'salad';
  if (word === 'shots' || word === 'shot') return 'shot';
  if (word === 'tornados' || word === 'tornadoes' || word === 'tornado') return 'tornado';
  if (word === 'samosas' || word === 'samosa') return 'samosa';
  if (word === 'desserts' || word === 'dessert') return 'dessert';

  if (word.length > 4 && word.endsWith('ies')) {
    return `${word.slice(0, -3)}y`;
  }
  if (word.length > 4 && word.endsWith('es') && !word.endsWith('ses')) {
    return word.slice(0, -2);
  }
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) {
    return word.slice(0, -1);
  }
  return word;
}

export function tokenizeSearchText(input: string): string[] {
  const norm = normalizeSearchText(input);
  if (!norm) return [];
  return norm.split(' ').filter(Boolean);
}

/**
 * Bounded Damerau-Levenshtein distance for typo-tolerant matching.
 * Supports transpositions (e.g. "piza", "chese", "tandori").
 */
export function damerauLevenshtein(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  if (Math.abs(m - n) > 2) return 99;

  const dp: number[][] = Array.from({ length: m + 1 }, () =>
    new Array<number>(n + 1).fill(0)
  );
  for (let i = 0; i <= m; i += 1) dp[i][0] = i;
  for (let j = 0; j <= n; j += 1) dp[0][j] = j;

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        dp[i][j] = Math.min(dp[i][j], dp[i - 2][j - 2] + 1);
      }
    }
  }
  return dp[m][n];
}

function getFuzzyThreshold(tokenLen: number): number {
  if (tokenLen <= 3) return 0; // Do not fuzzy-match tiny tokens to avoid noise
  if (tokenLen <= 6) return 1;
  return 2;
}

interface TokenMatchScore {
  matched: boolean;
  score: number;
  kind: 'exact' | 'stem' | 'prefix' | 'substring' | 'fuzzy' | 'none';
}

function matchTokenAgainstWords(
  rawToken: string,
  stemmedToken: string,
  targetWords: string[],
  targetStemmed: string[]
): TokenMatchScore {
  for (let i = 0; i < targetWords.length; i += 1) {
    if (targetWords[i] === rawToken) {
      return { matched: true, score: 100, kind: 'exact' };
    }
  }
  for (let i = 0; i < targetStemmed.length; i += 1) {
    if (targetStemmed[i] === stemmedToken) {
      return { matched: true, score: 92, kind: 'stem' };
    }
  }
  for (let i = 0; i < targetWords.length; i += 1) {
    if (targetWords[i].startsWith(rawToken) || targetStemmed[i].startsWith(stemmedToken)) {
      return { matched: true, score: 78, kind: 'prefix' };
    }
  }
  if (rawToken.length >= 3) {
    for (let i = 0; i < targetWords.length; i += 1) {
      if (targetWords[i].includes(rawToken)) {
        return { matched: true, score: 62, kind: 'substring' };
      }
    }
  }

  const maxDist = getFuzzyThreshold(rawToken.length);
  if (maxDist > 0) {
    let bestDist = maxDist + 1;
    for (let i = 0; i < targetWords.length; i += 1) {
      const candidate = targetWords[i];
      if (candidate.length < 3) continue;
      const dist = Math.min(
        damerauLevenshtein(rawToken, candidate),
        damerauLevenshtein(stemmedToken, targetStemmed[i])
      );
      if (dist <= maxDist && dist < bestDist) {
        bestDist = dist;
      }
    }
    if (bestDist <= maxDist) {
      return {
        matched: true,
        score: bestDist === 1 ? 52 : 38,
        kind: 'fuzzy',
      };
    }
  }

  return { matched: false, score: 0, kind: 'none' };
}

/**
 * Word-order-independent, partial, alias-aware, typo-tolerant smart search.
 */
export function smartSearchProducts(
  products: SearchableProduct[],
  rawQuery: string,
  categoryMap?: Map<number, string>
): ProductSearchResult[] {
  const normalizedQuery = normalizeSearchText(rawQuery);
  if (!normalizedQuery) {
    return products.map((product) => ({
      product,
      score: 0,
      matchType: 'exact',
      matchedTokens: [],
    }));
  }

  const queryTokens = tokenizeSearchText(rawQuery);
  const queryStemmed = queryTokens.map(stemWord);
  const results: ProductSearchResult[] = [];

  for (const product of products) {
    const categoryName =
      product.categoryName ?? categoryMap?.get(product.categoryId) ?? '';
    const normName =
      product.normalizedName || normalizeSearchText(product.name);
    const nameTokens = tokenizeSearchText(normName);
    const nameStemmed = nameTokens.map(stemWord);

    const aliasNorms = (product.aliases ?? []).map(normalizeSearchText).filter(Boolean);
    const keywordTokens = tokenizeSearchText(
      [...aliasNorms, product.searchKeywords ?? ''].join(' ')
    );
    const keywordStemmed = keywordTokens.map(stemWord);

    const categoryTokens = tokenizeSearchText(categoryName);
    const categoryStemmed = categoryTokens.map(stemWord);

    const descTokens = tokenizeSearchText(product.description ?? '');
    const descStemmed = descTokens.map(stemWord);

    // 1. Exact full product name match
    if (normName === normalizedQuery) {
      results.push({
        product,
        score: 1000,
        matchType: 'exact',
        matchedTokens: queryTokens,
      });
      continue;
    }

    // 2. Exact full alias match
    if (aliasNorms.includes(normalizedQuery)) {
      results.push({
        product,
        score: 920,
        matchType: 'alias',
        matchedTokens: queryTokens,
      });
      continue;
    }

    // 3. Per-token matching across Name -> Aliases/Keywords -> Category -> Description
    let allMatchedInName = true;
    let allMatchedAnywhere = true;
    let matchedCount = 0;
    let nameScore = 0;
    let aliasScore = 0;
    let categoryScore = 0;
    let usedFuzzy = false;
    const matchedTokens: string[] = [];

    for (let i = 0; i < queryTokens.length; i += 1) {
      const qRaw = queryTokens[i];
      const qStem = queryStemmed[i];

      const inName = matchTokenAgainstWords(qRaw, qStem, nameTokens, nameStemmed);
      if (inName.matched) {
        nameScore += inName.score;
        matchedCount += 1;
        matchedTokens.push(qRaw);
        if (inName.kind === 'fuzzy') usedFuzzy = true;
        continue;
      }

      allMatchedInName = false;

      const inAlias = matchTokenAgainstWords(
        qRaw,
        qStem,
        keywordTokens,
        keywordStemmed
      );
      if (inAlias.matched) {
        aliasScore += inAlias.score * 0.85;
        matchedCount += 1;
        matchedTokens.push(qRaw);
        if (inAlias.kind === 'fuzzy') usedFuzzy = true;
        continue;
      }

      const inCategory = matchTokenAgainstWords(
        qRaw,
        qStem,
        categoryTokens,
        categoryStemmed
      );
      if (inCategory.matched) {
        categoryScore += inCategory.score * 0.65;
        matchedCount += 1;
        matchedTokens.push(qRaw);
        if (inCategory.kind === 'fuzzy') usedFuzzy = true;
        continue;
      }

      const inDesc = matchTokenAgainstWords(qRaw, qStem, descTokens, descStemmed);
      if (inDesc.matched) {
        categoryScore += inDesc.score * 0.5;
        matchedCount += 1;
        matchedTokens.push(qRaw);
        if (inDesc.kind === 'fuzzy') usedFuzzy = true;
        continue;
      }

      allMatchedAnywhere = false;
    }

    if (matchedCount === 0) continue;

    // For multi-word queries, require all words to match unless it's a very strong name match
    if (queryTokens.length >= 2 && !allMatchedAnywhere) {
      // Only allow partial multi-word match when >= 75% of words match cleanly in name
      if (matchedCount / queryTokens.length < 0.75) continue;
    }

    // Bonus for exact phrase substring or reversed-word order match
    let bonus = 0;
    if (normName.startsWith(normalizedQuery)) bonus += 160;
    else if (normName.includes(normalizedQuery)) bonus += 100;

    if (allMatchedInName && nameTokens.length === queryTokens.length) {
      // e.g. "Tandoori Patties" matches "Patties Tandoori" perfectly
      bonus += 240;
    } else if (allMatchedInName) {
      bonus += 150;
    } else if (allMatchedAnywhere) {
      bonus += 80;
    }

    const totalScore = Math.round(
      nameScore + aliasScore + categoryScore + bonus - (usedFuzzy ? 25 : 0)
    );

    let matchType: ProductSearchResult['matchType'] = 'partial';
    if (allMatchedInName && !usedFuzzy) matchType = 'all_keywords';
    else if (aliasScore > nameScore && aliasScore >= categoryScore) matchType = 'alias';
    else if (categoryScore > nameScore && categoryScore > aliasScore) matchType = 'category';
    else if (usedFuzzy) matchType = 'fuzzy';

    results.push({
      product,
      score: totalScore,
      matchType,
      matchedTokens,
    });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.product.name.localeCompare(b.product.name);
  });

  return results;
}

/**
 * Splits a text string into highlighted vs plain segments for UI rendering.
 */
export function getHighlightSegments(
  text: string,
  query: string
): Array<{ text: string; highlight: boolean }> {
  const tokens = tokenizeSearchText(query).filter((t) => t.length >= 2);
  if (tokens.length === 0) return [{ text, highlight: false }];

  const escaped = tokens
    .sort((a, b) => b.length - a.length)
    .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(regex);

  return parts
    .filter((p) => p.length > 0)
    .map((part) => ({
      text: part,
      highlight: tokens.some(
        (t) =>
          part.toLowerCase() === t ||
          stemWord(part.toLowerCase()) === stemWord(t)
      ),
    }));
}
