import {Type, type Schema} from '@google/genai';
import type {AssetType, InspectionCheckItem, InspectionResult, ValidationStatus} from '../types/market.ts';

export const GEMINI_INSPECTION_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    overall_status: {
      type: Type.STRING,
      description: 'Must be strictly one of: APPROVED, REVIEW, REJECTED',
    },
    confidence: {
      type: Type.INTEGER,
      description: 'Confidence score from 0 to 100',
    },
    summary: {
      type: Type.STRING,
      description: 'Concise Persian summary report of the inspection',
    },
    checks: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          price_type: {
            type: Type.STRING,
            description: 'One of: gold_18k, gold_mesghal, xau',
          },
          status: {
            type: Type.STRING,
            description: 'One of: APPROVED, REVIEW, REJECTED',
          },
          issue: {
            type: Type.STRING,
            nullable: true,
            description: 'Short machine identifier of issue or null',
          },
          explanation: {
            type: Type.STRING,
            description: 'Persian explanation of check result',
          },
        },
        required: ['price_type', 'status', 'explanation'],
      },
    },
    anomalies: {
      type: Type.ARRAY,
      items: {type: Type.STRING},
      description: 'List of detected anomalies in Persian',
    },
    recommendations: {
      type: Type.ARRAY,
      items: {type: Type.STRING},
      description: 'List of actionable recommendations in Persian',
    },
    checked_at: {
      type: Type.STRING,
      description: 'ISO 8601 UTC timestamp of inspection',
    },
  },
  required: [
    'overall_status',
    'confidence',
    'summary',
    'checks',
    'anomalies',
    'recommendations',
    'checked_at',
  ],
};

const VALID_STATUSES: ValidationStatus[] = ['APPROVED', 'REVIEW', 'REJECTED'];
const VALID_ASSET_TYPES: AssetType[] = ['gold_18k', 'gold_mesghal', 'xau'];

export function validateInspectionPayload(
  raw: unknown,
  modelName: string,
  primaryPriceId: number | null
): InspectionResult | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;

  if (
    typeof obj.overall_status !== 'string' ||
    !VALID_STATUSES.includes(obj.overall_status as ValidationStatus)
  ) {
    return null;
  }

  if (
    typeof obj.confidence !== 'number' ||
    !Number.isFinite(obj.confidence) ||
    obj.confidence < 0 ||
    obj.confidence > 100
  ) {
    return null;
  }

  if (typeof obj.summary !== 'string' || obj.summary.trim().length < 5) {
    return null;
  }

  if (!Array.isArray(obj.checks) || obj.checks.length === 0) {
    return null;
  }

  const normalizedChecks: InspectionCheckItem[] = [];
  for (const item of obj.checks) {
    if (!item || typeof item !== 'object') return null;
    const c = item as Record<string, unknown>;
    if (
      typeof c.price_type !== 'string' ||
      !VALID_ASSET_TYPES.includes(c.price_type as AssetType)
    ) {
      return null;
    }
    if (typeof c.status !== 'string' || !VALID_STATUSES.includes(c.status as ValidationStatus)) {
      return null;
    }
    if (typeof c.explanation !== 'string' || !c.explanation.trim()) {
      return null;
    }
    normalizedChecks.push({
      price_type: c.price_type as AssetType,
      status: c.status as ValidationStatus,
      issue: typeof c.issue === 'string' && c.issue.trim() ? c.issue.trim() : null,
      explanation: c.explanation.trim(),
    });
  }

  const anomalies = Array.isArray(obj.anomalies)
    ? obj.anomalies.filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
    : [];

  const recommendations = Array.isArray(obj.recommendations)
    ? obj.recommendations.filter((r): r is string => typeof r === 'string' && r.trim().length > 0)
    : [];

  const checkedAt =
    typeof obj.checked_at === 'string' && !Number.isNaN(Date.parse(obj.checked_at))
      ? new Date(obj.checked_at).toISOString()
      : new Date().toISOString();

  return {
    price_id: primaryPriceId,
    overall_status: obj.overall_status as ValidationStatus,
    confidence: Math.round(obj.confidence),
    summary: obj.summary.trim(),
    checks: normalizedChecks,
    anomalies,
    recommendations,
    model_name: modelName,
    checked_at: checkedAt,
  };
}
