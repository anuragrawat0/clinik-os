import { Badge } from '@/components/ui/badge';

const labels: Record<string, ['positive' | 'warning' | 'negative', string] | undefined> = {
  normal: ['positive', 'Normal'],
  low: ['warning', 'Low'],
  high: ['warning', 'High'],
  critical: ['negative', 'Critical'],
  abnormal: ['warning', 'Abnormal'],
};

/** The unit belongs to the number. It follows the text only when there is no number. */
export function resultValue({
  valueNumeric,
  valueText,
  unit,
}: {
  valueNumeric?: string | null;
  valueText?: string | null;
  unit?: string | null;
}) {
  const withUnit = (value?: string | null) => [value, unit].filter(Boolean).join(' ');
  return valueNumeric
    ? [withUnit(valueNumeric), valueText].filter(Boolean).join(' · ')
    : valueText
      ? withUnit(valueText)
      : '';
}

export function ResultLabel({ value }: { value?: string | null }) {
  if (!value) return null;
  const [tone, label] = labels[value] ?? ['warning', value];
  return <Badge tone={tone}>{label}</Badge>;
}
