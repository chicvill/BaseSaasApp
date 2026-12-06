export interface AnalysisResult {
  type: 'TETO' | 'EGEN';
  confidence: number;
  tetoScore?: number;
  egenScore?: number;
  description: string;
  traits: {
    label: string;
    value: string;
  }[];
  stylingAdvice: {
    fashion: string;
    makeup: string;
    hair: string;
    vibe: string;
  };
  is_mock?: boolean;
  error_message?: string;
}

export async function analyzeFace(base64Image: string): Promise<AnalysisResult> {
  const res = await fetch('/api/face_analy/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: base64Image }),
  });

  if (!res.ok) {
    let detail = '분석 중 오류가 발생했습니다.';
    try {
      const errData = await res.json();
      if (errData?.detail) detail = errData.detail;
    } catch (_) {}
    throw new Error(detail);
  }

  return (await res.json()) as AnalysisResult;
}

export async function generateHairPreview(
  base64Image: string,
  hairDescription: string
): Promise<string> {
  const res = await fetch('/api/face_analy/hair-preview', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ image: base64Image, hair: hairDescription }),
  });

  if (!res.ok) {
    let detail = '헤어 스타일 이미지 생성 중 오류가 발생했습니다.';
    try {
      const errData = await res.json();
      if (errData?.detail) detail = errData.detail;
    } catch (_) {}
    throw new Error(detail);
  }

  const data = await res.json();
  if (!data?.image) {
    throw new Error('헤어 스타일 이미지를 생성하지 못했습니다.');
  }
  return data.image as string;
}
