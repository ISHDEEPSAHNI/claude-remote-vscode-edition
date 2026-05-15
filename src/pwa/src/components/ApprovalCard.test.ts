// Pure-logic tests for the AskUserQuestion popup machinery in ApprovalCard.
// We don't render the component (no @testing-library/react in this project) —
// we test the parsing + answer-encoding helpers directly. Those are the only
// pieces with non-trivial behavior; the JSX is markup over them.

import { describe, it, expect } from 'vitest';
import { parseAskUserQuestion, buildAnswerReason } from './ApprovalCard';

describe('parseAskUserQuestion', () => {
  it('returns null when input has no questions array', () => {
    expect(parseAskUserQuestion({})).toBeNull();
    expect(parseAskUserQuestion({ questions: 'oops' })).toBeNull();
    expect(parseAskUserQuestion({ questions: [] })).toBeNull();
  });

  it('returns null when the first question has no usable options', () => {
    expect(parseAskUserQuestion({ questions: [{ question: 'X?' }] })).toBeNull();
    expect(parseAskUserQuestion({ questions: [{ question: 'X?', options: [] }] })).toBeNull();
    expect(parseAskUserQuestion({ questions: [{ question: 'X?', options: [{ description: 'no label' }] }] })).toBeNull();
  });

  it('parses a single-select question with labels + descriptions', () => {
    const parsed = parseAskUserQuestion({
      questions: [{
        question: 'Which library?',
        options: [
          { label: 'date-fns', description: 'modern, tree-shakable' },
          { label: 'dayjs', description: 'tiny, moment-like' },
        ],
      }],
    });
    expect(parsed).toEqual({
      question: 'Which library?',
      multiSelect: false,
      options: [
        { label: 'date-fns', description: 'modern, tree-shakable' },
        { label: 'dayjs', description: 'tiny, moment-like' },
      ],
    });
  });

  it('honors multiSelect: true', () => {
    const parsed = parseAskUserQuestion({
      questions: [{
        question: 'Which features?',
        multiSelect: true,
        options: [{ label: 'A' }, { label: 'B' }],
      }],
    });
    expect(parsed?.multiSelect).toBe(true);
  });

  it('skips options without a label and keeps the rest', () => {
    const parsed = parseAskUserQuestion({
      questions: [{
        question: 'Pick',
        options: [
          { label: '' },
          { label: 'Real Option' },
          { description: 'orphan' },
        ],
      }],
    });
    expect(parsed?.options).toEqual([{ label: 'Real Option', description: undefined }]);
  });

  it('ignores extra questions beyond the first (UI only renders one)', () => {
    const parsed = parseAskUserQuestion({
      questions: [
        { question: 'First', options: [{ label: 'A' }] },
        { question: 'Second', options: [{ label: 'B' }] },
      ],
    });
    expect(parsed?.question).toBe('First');
    expect(parsed?.options).toEqual([{ label: 'A', description: undefined }]);
  });

  it('coerces non-string labels defensively', () => {
    const parsed = parseAskUserQuestion({
      questions: [{
        question: 'X',
        options: [{ label: 42 }, { label: null }],
      }],
    });
    // 42 → "42" (kept), null → "" (filtered)
    expect(parsed?.options).toEqual([{ label: '42', description: undefined }]);
  });
});

describe('buildAnswerReason', () => {
  it('standard approval — returns the trimmed note or undefined', () => {
    expect(buildAnswerReason(false, [], '')).toBeUndefined();
    expect(buildAnswerReason(false, [], '   ')).toBeUndefined();
    expect(buildAnswerReason(false, [], 'looks dangerous')).toBe('looks dangerous');
    // picks are ignored when there's no question
    expect(buildAnswerReason(false, ['X'], 'no')).toBe('no');
  });

  it('AskUserQuestion — returns undefined when nothing selected and no note', () => {
    expect(buildAnswerReason(true, [], '')).toBeUndefined();
    expect(buildAnswerReason(true, [], '  ')).toBeUndefined();
  });

  it('AskUserQuestion — encodes a single selected option', () => {
    expect(buildAnswerReason(true, ['Option B'], '')).toBe('Selected: Option B');
  });

  it('AskUserQuestion — joins multi-select picks with " + "', () => {
    expect(buildAnswerReason(true, ['A', 'C'], '')).toBe('Selected: A + C');
  });

  it('AskUserQuestion — appends a trimmed note after the selection', () => {
    expect(buildAnswerReason(true, ['Option A'], '  because reasons  ')).toBe(
      'Selected: Option A — Note: because reasons',
    );
  });

  it('AskUserQuestion — note alone (no selection) is still emitted', () => {
    expect(buildAnswerReason(true, [], 'try a different approach entirely')).toBe(
      'Note: try a different approach entirely',
    );
  });
});
