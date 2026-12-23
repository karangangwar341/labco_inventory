-- CreateEnum
CREATE TYPE "ProcessLogStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'POSTED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ProcessConsumableCalcMode" AS ENUM ('PER_CYCLE', 'PER_ITEM_TOTAL', 'PER_ITEM_MATCH', 'MANUAL');

-- CreateEnum
CREATE TYPE "ProcessConsumableSource" AS ENUM ('AUTO_FORMULA', 'MANUAL');

-- CreateEnum
CREATE TYPE "ProcessValidationStatus" AS ENUM ('PASS', 'FAIL', 'PENDING');

-- AlterTable
ALTER TABLE "reservations" ADD COLUMN "process_log_consumable_id" TEXT;

-- CreateTable
CREATE TABLE "process_definitions" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "tracks_inventory" BOOLEAN NOT NULL DEFAULT true,
    "field_config_json" JSONB NOT NULL,
    "last_cartridge_no" TEXT,
    "last_cartridge_expiry" TIMESTAMP(3),
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "process_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "process_consumable_rules" (
    "id" TEXT NOT NULL,
    "process_definition_id" TEXT NOT NULL,
    "product_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "calc_mode" "ProcessConsumableCalcMode" NOT NULL,
    "match_item_type" TEXT,
    "quantity_per_unit" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "label" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "process_consumable_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "process_logs" (
    "id" TEXT NOT NULL,
    "project_id" TEXT NOT NULL,
    "process_definition_id" TEXT NOT NULL,
    "status" "ProcessLogStatus" NOT NULL DEFAULT 'DRAFT',
    "log_date" TIMESTAMP(3) NOT NULL,
    "cycle_or_load_no" TEXT,
    "cartridge_no" TEXT,
    "cartridge_expiry" TIMESTAMP(3),
    "receipt_time" TEXT,
    "start_time" TEXT,
    "sterilize_time" TEXT,
    "end_time" TEXT,
    "out_time" TEXT,
    "out_date" TIMESTAMP(3),
    "temperature" TEXT,
    "sterilization_duration" TEXT,
    "error_note" TEXT,
    "validation_code" TEXT,
    "validation_status" "ProcessValidationStatus",
    "validation_attachment_id" TEXT,
    "technician_name" TEXT,
    "staff_member_id" TEXT,
    "dept_staff_name" TEXT,
    "remarks" TEXT,
    "idempotency_key" TEXT,
    "posted_ledger_tx_id" TEXT,
    "reversal_ledger_tx_id" TEXT,
    "submitted_by_id" TEXT NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "rejection_reason" TEXT,
    "reversal_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "process_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "process_log_items" (
    "id" TEXT NOT NULL,
    "process_log_id" TEXT NOT NULL,
    "department_id" TEXT,
    "item_type" TEXT NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "issued_quantity" DECIMAL(18,4),
    "notes" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "process_log_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "process_log_consumables" (
    "id" TEXT NOT NULL,
    "process_log_id" TEXT NOT NULL,
    "rule_id" TEXT,
    "product_id" TEXT NOT NULL,
    "unit_id" TEXT NOT NULL,
    "planned_qty" DECIMAL(18,4) NOT NULL,
    "actual_qty" DECIMAL(18,4) NOT NULL,
    "base_quantity" DECIMAL(18,4) NOT NULL,
    "unit_name_snapshot" TEXT NOT NULL,
    "conversion_to_base_snapshot" DECIMAL(18,4) NOT NULL,
    "source" "ProcessConsumableSource" NOT NULL DEFAULT 'AUTO_FORMULA',
    "variance_reason" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "process_log_consumables_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "reservations_process_log_consumable_id_idx" ON "reservations"("process_log_consumable_id");

-- CreateIndex
CREATE UNIQUE INDEX "process_definitions_project_id_code_key" ON "process_definitions"("project_id", "code");

-- CreateIndex
CREATE INDEX "process_definitions_project_id_is_active_idx" ON "process_definitions"("project_id", "is_active");

-- CreateIndex
CREATE INDEX "process_consumable_rules_process_definition_id_is_active_idx" ON "process_consumable_rules"("process_definition_id", "is_active");

-- CreateIndex
CREATE INDEX "process_consumable_rules_product_id_idx" ON "process_consumable_rules"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "process_logs_idempotency_key_key" ON "process_logs"("idempotency_key");

-- CreateIndex
CREATE INDEX "process_logs_project_id_log_date_idx" ON "process_logs"("project_id", "log_date");

-- CreateIndex
CREATE INDEX "process_logs_process_definition_id_log_date_idx" ON "process_logs"("process_definition_id", "log_date");

-- CreateIndex
CREATE INDEX "process_logs_status_created_at_idx" ON "process_logs"("status", "created_at");

-- CreateIndex
CREATE INDEX "process_log_items_process_log_id_idx" ON "process_log_items"("process_log_id");

-- CreateIndex
CREATE INDEX "process_log_items_department_id_idx" ON "process_log_items"("department_id");

-- CreateIndex
CREATE INDEX "process_log_consumables_process_log_id_idx" ON "process_log_consumables"("process_log_id");

-- CreateIndex
CREATE INDEX "process_log_consumables_product_id_idx" ON "process_log_consumables"("product_id");

-- AddForeignKey
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_process_log_consumable_id_fkey" FOREIGN KEY ("process_log_consumable_id") REFERENCES "process_log_consumables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_definitions" ADD CONSTRAINT "process_definitions_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_definitions" ADD CONSTRAINT "process_definitions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_consumable_rules" ADD CONSTRAINT "process_consumable_rules_process_definition_id_fkey" FOREIGN KEY ("process_definition_id") REFERENCES "process_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_consumable_rules" ADD CONSTRAINT "process_consumable_rules_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_consumable_rules" ADD CONSTRAINT "process_consumable_rules_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "product_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_logs" ADD CONSTRAINT "process_logs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "projects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_logs" ADD CONSTRAINT "process_logs_process_definition_id_fkey" FOREIGN KEY ("process_definition_id") REFERENCES "process_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_logs" ADD CONSTRAINT "process_logs_validation_attachment_id_fkey" FOREIGN KEY ("validation_attachment_id") REFERENCES "attachments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_logs" ADD CONSTRAINT "process_logs_staff_member_id_fkey" FOREIGN KEY ("staff_member_id") REFERENCES "project_staff_members"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_logs" ADD CONSTRAINT "process_logs_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_logs" ADD CONSTRAINT "process_logs_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_log_items" ADD CONSTRAINT "process_log_items_process_log_id_fkey" FOREIGN KEY ("process_log_id") REFERENCES "process_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_log_items" ADD CONSTRAINT "process_log_items_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_log_consumables" ADD CONSTRAINT "process_log_consumables_process_log_id_fkey" FOREIGN KEY ("process_log_id") REFERENCES "process_logs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_log_consumables" ADD CONSTRAINT "process_log_consumables_rule_id_fkey" FOREIGN KEY ("rule_id") REFERENCES "process_consumable_rules"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_log_consumables" ADD CONSTRAINT "process_log_consumables_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "process_log_consumables" ADD CONSTRAINT "process_log_consumables_unit_id_fkey" FOREIGN KEY ("unit_id") REFERENCES "product_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
