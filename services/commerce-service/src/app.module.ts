import { Module } from "@nestjs/common";
import { AuthModule } from "./common/auth/auth.module";
import { IdempotencyModule } from "./common/idempotency/idempotency.module";
import { ObservabilityModule } from "./common/observability/observability.module";
import { DatabaseModule } from "./infrastructure/database/database.module";
import { ContractModule } from "./modules/contract/contract.module";
import { HealthModule } from "./modules/health/health.module";
import { InventoryModule } from "./modules/inventory/inventory.module";
import { InvoiceModule } from "./modules/invoice/invoice.module";
import { ProductModule } from "./modules/product/product.module";
import { ReportingModule } from "./modules/reporting/reporting.module";
import { SaleModule } from "./modules/sale/sale.module";
import { StockModule } from "./modules/stock/stock.module";

@Module({
  imports: [
    ObservabilityModule,
    DatabaseModule,
    IdempotencyModule,
    AuthModule,
    HealthModule,
    ProductModule,
    InventoryModule,
    StockModule,
    SaleModule,
    InvoiceModule,
    ReportingModule,
    ContractModule,
  ],
})
export class AppModule {}