import type { EvaluatorSuggestionDTO, EvaluatorSuggestionsDTO } from '@journal/shared-types';
import { prisma } from '../../db/client.js';
import { ErrorCode, HttpStatus } from '../../constants/http.constants.js';
import { AppError } from '../../middlewares/error.middleware.js';
import { AssignmentsService } from './assignments.service.js';
import { assertJournalWorkflow } from '../papers/conference-guard.js';

const STOP_WORDS = new Set([
  'about',
  'above',
  'across',
  'after',
  'against',
  'among',
  'based',
  'between',
  'beyond',
  'towards',
  'toward',
  'using',
  'under',
  'with',
  'within',
  'without',
  'from',
  'into',
  'over',
  'their',
  'there',
  'these',
  'those',
  'this',
  'that',
  'than',
  'then',
  'what',
  'when',
  'where',
  'which',
  'while',
  'study',
  'analysis',
  'approach',
  'method',
  'methods',
  'novel',
  'new',
  'case',
  'review',
  'practical',
  'applications',
  'application',
  'framework',
  'evaluation',
  'efficient',
  'effective',
]);

const KEYWORD_WEIGHT = 3;
const CATEGORY_WEIGHT = 2;
const TITLE_WEIGHT = 1;
const TITLE_TERM_CAP = 3;

/** Lower-cased words made of letters and digits (any script); punctuation and case never matter. */
export const words = (text: string): string[] =>
  (
    text
      .toLowerCase()
      .normalize('NFKC')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).filter(Boolean);

/** True when one phrase appears as a contiguous run of whole words inside the other ("graph" does not match "paragraph"). */
export function phrasesOverlap(a: string, b: string): boolean {
  const x = words(a);
  const y = words(b);
  if (x.length === 0 || y.length === 0) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  for (let i = 0; i + short.length <= long.length; i += 1) {
    if (short.every((w, j) => long[i + j] === w)) return true;
  }
  return false;
}

export const titleTerms = (title: string): string[] => [
  ...new Set(words(title).filter((w) => w.length >= 4 && !STOP_WORDS.has(w))),
];

export interface ManuscriptTerms {
  keywords: string[];
  subjectCategory: string;
  titleTerms: string[];
}

/**
 * Transparent keyword scoring: +3 per manuscript keyword that matches one of the evaluator's specializations
 * (as whole-word phrases), +2 when the subject category matches their discipline or a specialization, and +1 (at most
 * 3) for distinctive title words found in their expertise. No hidden model; every point is explained by `matchedTerms`.
 */
export function scoreEvaluator(
  terms: ManuscriptTerms,
  expertise: { discipline: string; specializations: string[] },
): { score: number; matchedTerms: string[] } {
  const matched = new Set<string>();
  let score = 0;
  const specs = expertise.specializations;

  for (const keyword of terms.keywords) {
    if (specs.some((s) => phrasesOverlap(keyword, s))) {
      score += KEYWORD_WEIGHT;
      matched.add(keyword);
    }
  }
  if (
    terms.subjectCategory &&
    [expertise.discipline, ...specs].some((s) => phrasesOverlap(terms.subjectCategory, s))
  ) {
    score += CATEGORY_WEIGHT;
    matched.add(terms.subjectCategory);
  }
  const expertiseWords = new Set([...words(expertise.discipline), ...specs.flatMap(words)]);
  let titleHits = 0;
  for (const term of terms.titleTerms) {
    if (titleHits >= TITLE_TERM_CAP) break;
    if (expertiseWords.has(term)) {
      titleHits += 1;
      score += TITLE_WEIGHT;
      matched.add(term);
    }
  }
  return { score, matchedTerms: [...matched] };
}

/**
 * Suggestions for editors. Built on the same candidate list the assignment dialog uses, so the exclusions can never
 * drift from the real rules: anyone with a blocking conflict (declared, an author, shared institutional domain, already
 * in the round, or the same affiliation as an author) is left out, as is anyone unavailable or at capacity.
 */
export class EvaluatorSuggestionService {
  public static async suggest(paperId: string, limit: number): Promise<EvaluatorSuggestionsDTO> {
    const paper = await prisma.paper.findUnique({
      where: { id: paperId },
      select: {
        id: true,
        title: true,
        keywords: true,
        subjectCategory: true,
        submissionTarget: true,
      },
    });
    if (!paper) {
      throw new AppError('Paper not found', HttpStatus.NOT_FOUND, ErrorCode.PAPER_NOT_FOUND);
    }
    assertJournalWorkflow(paper);
    const terms: ManuscriptTerms = {
      keywords: paper.keywords,
      // Guarded above: only a JOURNAL paper reaches this point.
      subjectCategory: paper.subjectCategory!,
      titleTerms: titleTerms(paper.title),
    };

    const candidates = await AssignmentsService.listCandidates(paperId);
    const excluded = {
      conflict: 0,
      sameAffiliation: 0,
      unavailable: 0,
      atCapacity: 0,
      noKeywordOverlap: 0,
    };
    const ranked: EvaluatorSuggestionDTO[] = [];

    for (const c of candidates) {
      // Same affiliation is a blocking-but-overridable conflict; suggestions never propose it (and count it apart).
      if (c.conflicts.some((x) => x !== 'SAME_AFFILIATION')) {
        excluded.conflict += 1;
        continue;
      }
      if (c.conflicts.includes('SAME_AFFILIATION')) {
        excluded.sameAffiliation += 1;
        continue;
      }
      if (c.warnings.includes('UNAVAILABLE') || !c.isAvailable) {
        excluded.unavailable += 1;
        continue;
      }
      if (c.warnings.includes('AT_CAPACITY') || c.activeReviewCount >= c.maxActiveReviews) {
        excluded.atCapacity += 1;
        continue;
      }
      const { score, matchedTerms } = scoreEvaluator(terms, c);
      if (score === 0) {
        excluded.noKeywordOverlap += 1;
        continue;
      }
      ranked.push({
        userId: c.userId,
        name: c.name,
        email: c.email,
        affiliation: c.affiliation,
        discipline: c.discipline,
        specializations: c.specializations,
        matchedTerms,
        score,
        activeReviewCount: c.activeReviewCount,
        maxActiveReviews: c.maxActiveReviews,
        completedReviewCount: c.completedReviewCount,
        qualityAverage: c.qualityAverage,
        qualityRatingCount: c.qualityRatingCount,
      });
    }

    // Best keyword match first; then the evaluator with the most spare capacity; then the better-rated; then by name.
    const load = (s: EvaluatorSuggestionDTO) =>
      s.activeReviewCount / Math.max(1, s.maxActiveReviews);
    ranked.sort(
      (a, b) =>
        b.score - a.score ||
        load(a) - load(b) ||
        (b.qualityAverage ?? -1) - (a.qualityAverage ?? -1) ||
        a.name.localeCompare(b.name),
    );

    return {
      paperId,
      basis: terms,
      suggestions: ranked.slice(0, limit),
      excluded,
    };
  }
}
