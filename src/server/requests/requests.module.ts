import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { AuthModule } from '../auth/auth.module';
import { InventoryModule } from '../inventory/inventory.module';
import { ShipmentsModule } from '../shipments/shipments.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ReservationsService } from './reservations.service';
import { RequestsService } from './requests.service';
import { RequestsController } from './requests.controller';
import { AiSettingsService } from './ai-settings.service';
import { BillTableParserService } from './bill-table-parser.service';
import { CatalogMatcherService } from './catalog-matcher.service';
import { OpenRouterBillExtractorService } from './openrouter-bill-extractor.service';
import { BillScanService } from './bill-scan.service';

@Module({
  imports: [PrismaModule, AuthModule, InventoryModule, ShipmentsModule, NotificationsModule],
  providers: [
    ReservationsService,
    RequestsService,
    AiSettingsService,
    BillTableParserService,
    CatalogMatcherService,
    OpenRouterBillExtractorService,
    BillScanService,
  ],
  controllers: [RequestsController],
  exports: [
    ReservationsService,
    RequestsService,
    AiSettingsService,
    BillTableParserService,
    CatalogMatcherService,
    OpenRouterBillExtractorService,
    BillScanService,
  ],
})
export class RequestsModule {}
