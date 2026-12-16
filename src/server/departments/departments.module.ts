import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { InventoryModule } from '../inventory/inventory.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { RequestsModule } from '../requests/requests.module';
import { DepartmentsService } from './departments.service';
import { DepartmentsController } from './departments.controller';
import { IndentScanService } from './indent-scan.service';

@Module({
  imports: [PrismaModule, InventoryModule, NotificationsModule, RequestsModule],
  controllers: [DepartmentsController],
  providers: [DepartmentsService, IndentScanService],
  exports: [DepartmentsService, IndentScanService],
})
export class DepartmentsModule {}
