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

  const normalizedOverallStatus =
    typeof obj.overall_status === 'string'
      ? (obj.overall_status.trim().toUpperCase() as ValidationStatus)
      : ('' as ValidationStatus);

  if (!VALID_STATUSES.includes(normalizedOverallStatus)) {
    return null;
  }

  const parsedConfidence =
    typeof obj.confidence === 'number'
      ? obj.confidence
      : typeof obj.confidence === 'string' && obj.confidence.trim()
      ? Number(obj.confidence.trim())
      : Number.NaN;

  if (!Number.isFinite(parsedConfidence) || parsedConfidence < 0 || parsedConfidence > 100) {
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
    const normalizedAssetType =
      typeof c.price_type === 'string'
        ? (c.price_type.trim().toLowerCase() as AssetType)
        : ('' as AssetType);
    if (!VALID_ASSET_TYPES.includes(normalizedAssetType)) {
      return null;
    }
    const normalizedCheckStatus =
      typeof c.status === 'string'
        ? (c.status.trim().toUpperCase() as ValidationStatus)
        : ('' as ValidationStatus);
    if (!VALID_STATUSES.includes(normalizedCheckStatus)) {
      return null;
    }
    if (typeof c.explanation !== 'string' || !c.explanation.trim()) {
      return null;
    }
    normalizedChecks.push({
      price_type: normalizedAssetType,
      status: normalizedCheckStatus,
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
    overall_status: normalizedOverallStatus,
    confidence: Math.round(parsedConfidence),
    summary: obj.summary.trim(),
    checks: normalizedChecks,
    anomalies,
    recommendations,
    model_name: modelName,
    checked_at: checkedAt,
  };
}
