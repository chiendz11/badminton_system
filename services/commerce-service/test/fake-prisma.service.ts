import { randomUUID } from "node:crypto";

type RecordMap = Record<string, any>;

export class FakePrismaService {
  products: RecordMap[] = [];
  inventoryBalances: RecordMap[] = [];
  stockReceipts: RecordMap[] = [];
  stockMovements: RecordMap[] = [];
  sales: RecordMap[] = [];
  invoices: RecordMap[] = [];
  partnerContracts: RecordMap[] = [];
  idempotencyRecords: RecordMap[] = [];
  outboxEvents: RecordMap[] = [];

  async onModuleInit(): Promise<void> {}
  async onModuleDestroy(): Promise<void> {}
  async ping(): Promise<boolean> {
    return true;
  }

  async $transaction<T>(fn: (tx: this) => Promise<T>): Promise<T> {
    const snapshot = structuredClone({
      products: this.products,
      inventoryBalances: this.inventoryBalances,
      stockReceipts: this.stockReceipts,
      stockMovements: this.stockMovements,
      sales: this.sales,
      invoices: this.invoices,
      partnerContracts: this.partnerContracts,
      idempotencyRecords: this.idempotencyRecords,
      outboxEvents: this.outboxEvents,
    });

    try {
      return await fn(this);
    } catch (error) {
      Object.assign(this, snapshot);
      throw error;
    }
  }

  product = {
    findMany: async (args?: any) => {
      let rows = [...this.products];
      if (args?.where?.id?.in) {
        const set = new Set(args.where.id.in);
        rows = rows.filter((p) => set.has(p.id));
      }
      if (args?.take) rows = rows.slice(0, args.take);
      return rows;
    },
    create: async ({ data }: any) => {
      if (
        data.barcode &&
        this.products.some((p) => p.barcode === data.barcode)
      ) {
        const err: any = new Error("Unique constraint failed");
        err.code = "P2002";
        throw err;
      }
      const now = new Date();
      const row = {
        id: randomUUID(),
        ...data,
        createdAt: now,
        updatedAt: now,
      };
      this.products.push(row);
      return row;
    },
  };

  inventoryBalance = {
    findMany: async ({ where, take }: any) => {
      let rows = this.inventoryBalances.filter(
        (b) => b.centerId === where.centerId,
      );
      if (take) rows = rows.slice(0, take);
      return rows;
    },
    upsert: async ({ where, create, update }: any) => {
      const { centerId, productId } = where.centerId_productId;
      let existing = this.inventoryBalances.find(
        (b) => b.centerId === centerId && b.productId === productId,
      );
      if (existing) {
        existing.quantity += update.quantity.increment;
        existing.updatedAt = new Date();
        return existing;
      }
      existing = {
        id: randomUUID(),
        centerId,
        productId,
        quantity: create.quantity,
        updatedAt: new Date(),
      };
      this.inventoryBalances.push(existing);
      return existing;
    },
    updateMany: async ({ where, data }: any) => {
      const existing = this.inventoryBalances.find(
        (b) =>
          b.centerId === where.centerId &&
          b.productId === where.productId &&
          b.quantity >= where.quantity.gte,
      );
      if (!existing) return { count: 0 };
      existing.quantity -= data.quantity.decrement;
      existing.updatedAt = new Date();
      return { count: 1 };
    },
    findUniqueOrThrow: async ({ where }: any) => {
      const { centerId, productId } = where.centerId_productId;
      const found = this.inventoryBalances.find(
        (b) => b.centerId === centerId && b.productId === productId,
      );
      if (!found) throw new Error("InventoryBalance not found");
      return found;
    },
  };

  stockReceipt = {
    create: async ({ data }: any) => {
      const receipt = {
        id: randomUUID(),
        centerId: data.centerId,
        supplier: data.supplier,
        totalCost: data.totalCost,
        currency: data.currency,
        actorId: data.actorId,
        createdAt: new Date(),
        items: data.items.create,
      };
      this.stockReceipts.push(receipt);
      return receipt;
    },
  };

  stockMovement = {
    create: async ({ data }: any) => {
      const row = { id: randomUUID(), ...data, createdAt: new Date() };
      this.stockMovements.push(row);
      return row;
    },
  };

  sale = {
    create: async ({ data }: any) => {
      const now = new Date();
      const invoice = {
        ...data.invoice.create,
        saleId: data.id,
        createdAt: now,
      };
      this.invoices.push(invoice);

      const sale = {
        id: data.id,
        centerId: data.centerId,
        cashierUserId: data.cashierUserId,
        totalAmount: data.totalAmount,
        currency: data.currency,
        paymentMethod: data.paymentMethod,
        status: data.status,
        createdAt: now,
        items: data.items.create,
        invoice,
      };
      this.sales.push(sale);
      return sale;
    },
    findUnique: async ({ where }: any) => {
      return this.sales.find((s) => s.id === where.id) ?? null;
    },
    aggregate: async ({ where }: any) => {
      const matched = this.sales.filter(
        (s) =>
          s.centerId === where.centerId &&
          s.status === where.status &&
          s.createdAt >= where.createdAt.gte &&
          s.createdAt <= where.createdAt.lte,
      );
      return {
        _count: { id: matched.length },
        _sum: {
          totalAmount: matched.reduce((acc, s) => acc + s.totalAmount, 0),
        },
      };
    },
  };

  invoice = {
    findUnique: async ({ where }: any) => {
      const inv = this.invoices.find((i) => i.id === where.id);
      if (!inv) return null;
      const sale = this.sales.find((s) => s.id === inv.saleId);
      return { ...inv, sale };
    },
  };

  partnerContract = {
    findFirst: async ({ where }: any) => {
      return (
        this.partnerContracts.find(
          (c) =>
            c.centerId === where.centerId &&
            c.managerId === where.managerId &&
            c.status === where.status,
        ) ?? null
      );
    },
    findMany: async ({ where, take }: any) => {
      let rows = this.partnerContracts.filter((c) => {
        if (where.centerId && c.centerId !== where.centerId) return false;
        if (where.status && c.status !== where.status) return false;
        if (where.managerId && c.managerId !== where.managerId) return false;
        return true;
      });
      if (take) rows = rows.slice(0, take);
      return rows;
    },
    findUnique: async ({ where }: any) => {
      return this.partnerContracts.find((c) => c.id === where.id) ?? null;
    },
    create: async ({ data }: any) => {
      const now = new Date();
      const row = {
        id: randomUUID(),
        ...data,
        statusNote: null,
        createdAt: now,
        updatedAt: now,
      };
      this.partnerContracts.push(row);
      return row;
    },
    update: async ({ where, data }: any) => {
      const existing = this.partnerContracts.find((c) => c.id === where.id);
      if (!existing) throw new Error("Contract not found");
      Object.assign(existing, data, { updatedAt: new Date() });
      return existing;
    },
  };

  idempotencyRecord = {
    findUnique: async ({ where }: any) => {
      const key = where.actorId_operation_idempotencyKey;
      return (
        this.idempotencyRecords.find(
          (r) =>
            r.actorId === key.actorId &&
            r.operation === key.operation &&
            r.idempotencyKey === key.idempotencyKey,
        ) ?? null
      );
    },
    create: async ({ data }: any) => {
      const row = { id: randomUUID(), ...data, createdAt: new Date() };
      this.idempotencyRecords.push(row);
      return row;
    },
  };

  outboxEvent = {
    create: async ({ data }: any) => {
      const row = {
        id: randomUUID(),
        ...data,
        publishedAt: null,
        createdAt: new Date(),
      };
      this.outboxEvents.push(row);
      return row;
    },
  };
}