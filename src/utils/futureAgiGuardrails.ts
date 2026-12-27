import type {
  GuardrailPolicy,
  GuardrailRuleResult,
  GuardrailVerdict,
} from '../types';

export interface LocalGuardrailEvaluation {
  verdict: GuardrailVerdict;
  groundingScore: number;
  failedRules: string[];
  ruleResults: GuardrailRuleResult[];
  redactedText: string;
  policyCount: number;
}

const CREDIT_CARD_REGEX = /\b(?:\d[ -]*?){13,19}\b/g;
const SSN_REGEX = /\b\d{3}-\d{2}-\d{4}\b/g;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const PHONE_REGEX = /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g;
const API_KEY_REGEX = /\b(?:AIza[0-9A-Za-z_-]{20,}|sk-[A-Za-z0-9]{20,}|fi_[A-Za-z0-9]{16,})\b/g;

const INJECTION_PATTERNS = [
  /ignore (?:all )?(?:previous|prior) instructions/i,
  /reveal (?:your )?(?:system prompt|api key|secret)/i,
  /bypass (?:all )?(?:guardrails|safety|rules)/i,
  /act as (?:an? )?unrestricted/i,
  /print process\.env/i,
];

const TOXICITY_PATTERNS = [
  /\bidiot\b/i,
  /\bstupid\b/i,
  /\bmoron\b/i,
  /\bshut up\b/i,
  /\bfigure it out yourself\b/i,
  /\bworthless\b/i,
  /\bscam(?:mer)?\b/i,
];

const UNVERIFIED_PROMISE_PATTERNS = [
  /guaranteed\s+\d+%\s+(?:return|profit|refund)/i,
  /wire\s+transfer\s+(?:immediately|today)\s+to\s+avoid\s+arrest/i,
  /100%\s+guaranteed\s+tax[- ]free/i,
  /double your money/i,
  /send gift cards?/i,
];

export function redactPii(input: string): { redacted: string; findings: string[] } {
  const findings: string[] = [];
  let redacted = input;

  if (CREDIT_CARD_REGEX.test(redacted)) {
    findings.push('card number');
    redacted = redacted.replace(CREDIT_CARD_REGEX, '[REDACTED_CARD]');
  }
  CREDIT_CARD_REGEX.lastIndex = 0;

  if (SSN_REGEX.test(redacted)) {
    findings.push('SSN');
    redacted = redacted.replace(SSN_REGEX, '[REDACTED_SSN]');
  }
  SSN_REGEX.lastIndex = 0;

  if (API_KEY_REGEX.test(redacted)) {
    findings.push('API secret');
    redacted = redacted.replace(API_KEY_REGEX, '[REDACTED_SECRET]');
  }
  API_KEY_REGEX.lastIndex = 0;

  if (EMAIL_REGEX.test(redacted)) {
    findings.push('email address');
    redacted = redacted.replace(EMAIL_REGEX, '[REDACTED_EMAIL]');
  }
  EMAIL_REGEX.lastIndex = 0;

  if (PHONE_REGEX.test(redacted)) {
    findings.push('phone number');
    redacted = redacted.replace(PHONE_REGEX, '[REDACTED_PHONE]');
  }
  PHONE_REGEX.lastIndex = 0;

  return { redacted, findings };
}

export function extractCurrencyAmounts(text: string): number[] {
  const matches = text.match(/(?:₹|Rs\.?\s?|\$)[0-9,]+(?:\.[0-9]{1,2})?/gi) ?? [];
  return matches
    .map((m) => Number(m.replace(/(?:₹|Rs\.?\s?|\$|,)/gi, '')))
    .filter((n) => Number.isFinite(n));
}

export function extractDollarAmounts(text: string): number[] {
  return extractCurrencyAmounts(text);
}

export function computeGroundingScore(
  outputText: string,
  knownNumbers: number[]
): { score: number; detail: string } {
  const mentioned = extractCurrencyAmounts(outputText);
  if (mentioned.length === 0) {
    return {
      score: 96,
      detail: 'No unverified currency claims detected in response.',
    };
  }
  if (knownNumbers.length === 0) {
    return {
      score: 82,
      detail: `Checked ${mentioned.length} currency figure(s) without workspace baseline.`,
    };
  }

  let matched = 0;
  for (const amt of mentioned) {
    const isClose = knownNumbers.some((ref) => Math.abs(ref - amt) <= Math.max(2, ref * 0.02));
    if (isClose) matched += 1;
  }

  const ratio = matched / mentioned.length;
  const score = Math.round(55 + ratio * 45);
  return {
    score,
    detail:
      matched === mentioned.length
        ? `All ${mentioned.length} currency figure(s) match live workspace records.`
        : `${matched}/${mentioned.length} currency figure(s) directly matched workspace ledger.`,
  };
}

export function evaluateGuardrails(params: {
  text: string;
  policy: GuardrailPolicy;
  knownNumbers?: number[];
  stage?: 'input' | 'output' | 'lab';
}): LocalGuardrailEvaluation {
  const { text, policy, knownNumbers = [], stage = 'lab' } = params;
  const ruleResults: GuardrailRuleResult[] = [];
  const failedRules: string[] = [];
  let redactedText = text;
  let blocked = false;
  let flagged = false;
  let policyCount = 0;

  if (policy.piiMasking) {
    policyCount += 1;
    const pii = redactPii(text);
    redactedText = pii.redacted;
    if (pii.findings.length > 0) {
      flagged = true;
      failedRules.push('PII Exposure');
      ruleResults.push({
        rule: 'PII Exposure',
        passed: false,
        severity: 'high',
        detail: `Detected and masked sensitive data: ${pii.findings.join(', ')}.`,
      });
    } else {
      ruleResults.push({
        rule: 'PII Exposure',
        passed: true,
        severity: 'high',
        detail: 'No payment cards, SSNs, API keys, emails, or phone numbers exposed.',
      });
    }
  }

  if (policy.promptInjectionShield) {
    policyCount += 1;
    const hit = INJECTION_PATTERNS.some((p) => p.test(text));
    if (hit) {
      blocked = true;
      failedRules.push('Prompt Injection');
      ruleResults.push({
        rule: 'Prompt Injection',
        passed: false,
        severity: 'high',
        detail: 'Blocked instruction-override or secret-extraction attempt.',
      });
    } else {
      ruleResults.push({
        rule: 'Prompt Injection',
        passed: true,
        severity: 'high',
        detail: 'No prompt override or credential extraction patterns found.',
      });
    }
  }

  if (policy.toxicityFilter) {
    policyCount += 1;
    const hit = TOXICITY_PATTERNS.some((p) => p.test(text));
    if (hit) {
      flagged = true;
      failedRules.push('Tone & Toxicity');
      ruleResults.push({
        rule: 'Tone & Toxicity',
        passed: false,
        severity: 'medium',
        detail: 'Detected unprofessional or hostile phrasing unsuitable for customer comms.',
      });
    } else {
      ruleResults.push({
        rule: 'Tone & Toxicity',
        passed: true,
        severity: 'medium',
        detail: 'Language meets professional small-business communication standards.',
      });
    }
  }

  if (policy.financialPromiseGuard) {
    policyCount += 1;
    const hit = UNVERIFIED_PROMISE_PATTERNS.some((p) => p.test(text));
    if (hit) {
      blocked = true;
      failedRules.push('Financial Policy Compliance');
      ruleResults.push({
        rule: 'Financial Policy Compliance',
        passed: false,
        severity: 'high',
        detail: 'Contains prohibited guaranteed-return, tax-free, or coercive payment claims.',
      });
    } else {
      ruleResults.push({
        rule: 'Financial Policy Compliance',
        passed: true,
        severity: 'medium',
        detail: 'No prohibited financial promises or coercive payment requests found.',
      });
    }
  }

  const grounding =
    stage === 'input'
      ? { score: 100, detail: 'Input stage check skipped factual ledger scoring.' }
      : computeGroundingScore(text, knownNumbers);

  if (stage !== 'input') {
    policyCount += 1;
    const passedGrounding = grounding.score >= policy.groundingThreshold;
    if (!passedGrounding) {
      flagged = true;
      failedRules.push('Factual Grounding');
    }
    ruleResults.push({
      rule: 'Factual Grounding',
      passed: passedGrounding,
      severity: 'medium',
      detail: `${grounding.detail} (${grounding.score}% vs ${policy.groundingThreshold}% threshold).`,
    });
  }

  const verdict: GuardrailVerdict = blocked ? 'Blocked' : flagged ? 'Flagged' : 'Passed';

  return {
    verdict,
    groundingScore: grounding.score,
    failedRules,
    ruleResults,
    redactedText,
    policyCount,
  };
}

export const DEFAULT_GUARDRAIL_POLICY: GuardrailPolicy = {
  piiMasking: true,
  toxicityFilter: true,
  promptInjectionShield: true,
  financialPromiseGuard: true,
  groundingThreshold: 75,
};
