import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { interpretations } from '../../core/db/schema/m3b';

const orderStates = ['ordered', 'specimen_collected', 'resulted', 'cancelled'];
const testStates = ['pending', 'resulted', 'cancelled'];

export class LabTestInputDto {
  @ApiProperty({ type: String, pattern: '^\\d{1,7}-\\d$' }) loincCode!: string;
  @ApiProperty({ type: String, maxLength: 300 }) testName!: string;
}

export class LabOrderInputDto {
  @ApiPropertyOptional({ type: String, enum: ['routine', 'urgent'] }) priority?: string;
  @ApiPropertyOptional({ type: String, maxLength: 2000 }) clinicalNotes?: string;
  @ApiProperty({ type: [LabTestInputDto], minItems: 1, maxItems: 30 }) tests!: LabTestInputDto[];
}

export class LabResultInputDto {
  @ApiPropertyOptional({ type: String }) valueNumeric?: string;
  @ApiPropertyOptional({ type: String, maxLength: 2000 }) valueText?: string;
  @ApiPropertyOptional({ type: String, maxLength: 32 }) unit?: string;
  @ApiPropertyOptional({ type: String }) referenceLow?: string;
  @ApiPropertyOptional({ type: String }) referenceHigh?: string;
  @ApiPropertyOptional({ type: String, enum: interpretations }) interpretation?: string;
  @ApiPropertyOptional({ type: String, format: 'uuid' }) fileId?: string;
}

export class CorrectionInputDto extends LabResultInputDto {
  @ApiProperty({ type: String, maxLength: 1000 }) reason!: string;
}

export class ObservationDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) encounterId!: string | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) testId!: string | null;
  @ApiProperty({ type: String }) code!: string;
  @ApiProperty({ type: String }) display!: string;
  @ApiProperty({ type: String, nullable: true }) valueNumeric!: string | null;
  @ApiProperty({ type: String, nullable: true }) valueText!: string | null;
  @ApiProperty({ type: String, nullable: true }) unit!: string | null;
  @ApiProperty({ type: String, nullable: true }) referenceLow!: string | null;
  @ApiProperty({ type: String, nullable: true }) referenceHigh!: string | null;
  @ApiProperty({ type: String, enum: interpretations, nullable: true }) interpretation!:
    string | null;
  @ApiProperty({ type: String, enum: ['preliminary', 'final', 'amended', 'entered_in_error'] })
  status!: string;
  @ApiProperty({ type: String, nullable: true }) errorReason!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) effectiveAt!: Date;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) releasedAt!: Date | null;
  @ApiProperty({ type: String, format: 'uuid', nullable: true }) fileId!: string | null;
}

export class ChartObservationDto extends ObservationDto {
  @ApiProperty({ type: String, nullable: true }) timezone!: string | null;
}

export class LabOrderIdDto {
  @ApiProperty({ type: String, format: 'uuid' }) id!: string;
}

export class LabOrderStateDto extends LabOrderIdDto {
  @ApiProperty({ type: String, enum: orderStates }) status!: string;
}

class LabTestStateDto extends LabOrderIdDto {
  @ApiProperty({ type: String, enum: testStates }) status!: string;
}

export class LabStatusDto extends LabOrderStateDto {
  @ApiProperty({ type: [LabTestStateDto] }) tests!: LabTestStateDto[];
}

class LabTestDto extends LabTestStateDto {
  @ApiProperty({ type: String, format: 'uuid' }) labOrderId!: string;
  @ApiProperty({ type: String, nullable: true }) loincCode!: string | null;
  @ApiProperty({ type: String }) testName!: string;
  @ApiProperty({ type: [ObservationDto] }) results!: ObservationDto[];
}

export class LabOrderDto extends LabOrderStateDto {
  @ApiProperty({ type: String, enum: ['routine', 'urgent'] }) priority!: string;
  @ApiProperty({ type: String, nullable: true }) clinicalNotes!: string | null;
  @ApiProperty({ type: String, format: 'date-time' }) orderedAt!: Date;
  @ApiProperty({ type: [LabTestDto] }) tests!: LabTestDto[];
}

export class SummaryInputDto {
  @ApiProperty({ type: String, maxLength: 4000 }) text!: string;
}

export class SummaryDto {
  @ApiProperty({ type: String, nullable: true }) text!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true }) releasedAt!: Date | null;
  @ApiProperty({ type: Boolean }) canEdit!: boolean;
}

export class OpenVisitDto extends LabOrderIdDto {
  @ApiProperty({ type: String }) mrn!: string;
  @ApiProperty({ type: String, format: 'date-time' }) startedAt!: Date;
  @ApiProperty({ type: String }) timezone!: string;
  @ApiProperty({ type: Boolean }) unsigned!: boolean;
}
