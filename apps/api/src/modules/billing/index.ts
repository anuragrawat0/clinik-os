import { Module } from '@nestjs/common';
import { apiConfig, database } from '../../app.wiring';
import { AccessModule } from '../../core/access/access.module';
import { AuditModule } from '../../core/audit';
import { stripeIsReal } from '../../core/config/config';
import {
  BillingController,
  PortalBillingController,
  StripeWebhookController,
} from './billing.controller';
import { BillingService } from './billing.service';
import { PortalBillingService } from './portal-billing.service';
import { FakePaymentsProvider, PAYMENTS, StripePaymentsProvider } from './stripe';
import { StripeWebhookService } from './webhook.service';

@Module({
  imports: [database, AuditModule.register(database), AccessModule],
  exports: [PortalBillingService],
  controllers: [BillingController, PortalBillingController, StripeWebhookController],
  providers: [
    BillingService,
    PortalBillingService,
    StripeWebhookService,
    {
      provide: PAYMENTS,
      useFactory: () =>
        stripeIsReal(apiConfig) && apiConfig.STRIPE_SECRET_KEY
          ? new StripePaymentsProvider(apiConfig.STRIPE_SECRET_KEY)
          : new FakePaymentsProvider(),
    },
  ],
})
export class BillingModule {}
export { PortalBillingService };
export { PortalInvoiceDto } from './billing.dto';
