import "dotenv/config";
import { PrismaClient } from "../generated/client";
const prisma = new PrismaClient();
export const CENTER_ID = "11111111-1111-4111-8111-111111111111";
async function seed() {
  await prisma.center.upsert({
    where: { id: CENTER_ID },
    update: {},
    create: {
      id: CENTER_ID,
      name: "Cầu Lông Xanh — Cầu Giấy",
      address: "18 Duy Tân, Cầu Giấy, Hà Nội",
      phone: "0901234567",
      managerId: "demo-manager",
      description:
        "Sân thảm trong nhà, thoáng mát. Chọn sân và khung giờ phù hợp để bắt đầu buổi chơi.",
      facilities: ["Bãi đỗ xe", "Phòng thay đồ", "Nước uống", "Sân thảm"],
      pricing: {
        create: [
          {
            dayType: "WEEKDAY",
            startMinute: 300,
            endMinute: 1020,
            pricePerHour: 80000,
          },
          {
            dayType: "WEEKDAY",
            startMinute: 1020,
            endMinute: 1440,
            pricePerHour: 120000,
          },
          {
            dayType: "WEEKEND",
            startMinute: 300,
            endMinute: 1440,
            pricePerHour: 130000,
          },
        ],
      },
      courts: {
        create: [1, 2, 3, 4].map((n) => ({
          id: `22222222-2222-4222-8222-22222222222${n}`,
          name: `Sân ${n}`,
          surface: "thảm",
        })),
      },
    },
  });
  await Promise.all(
    [
      {
        code: "TRIAL_14",
        name: "Dùng thử 14 ngày",
        description: "Trải nghiệm đầy đủ quản lý lịch sân, quầy và VietQR.",
        billingCycle: "TRIAL" as const,
        priceVnd: 0,
        durationDays: 14,
        maxCourts: 10,
      },
      {
        code: "MONTHLY_STANDARD",
        name: "Gói Tháng Tiêu Chuẩn",
        description: "Phí SaaS cố định theo tháng, không thu hoa hồng trên từng đơn đặt sân.",
        billingCycle: "MONTHLY" as const,
        priceVnd: 500_000,
        durationDays: 30,
        maxCourts: 20,
      },
      {
        code: "QUARTERLY_PRO",
        name: "Gói Quý Tiết Kiệm",
        description: "Tiết kiệm 10% cho cụm sân hoạt động ổn định, hỗ trợ đa nhân viên.",
        billingCycle: "QUARTERLY" as const,
        priceVnd: 1_350_000,
        durationDays: 90,
        maxCourts: 40,
      },
      {
        code: "YEARLY_PRO",
        name: "Gói Năm Doanh Nghiệp",
        description: "Tiết kiệm 20%, ưu tiên mở thêm chi nhánh và tích hợp PayOS tự động.",
        billingCycle: "YEARLY" as const,
        priceVnd: 4_800_000,
        durationDays: 365,
        maxCourts: null,
      },
    ].map((plan) =>
      prisma.subscriptionPlan.upsert({
        where: { code: plan.code },
        update: {},
        create: { ...plan, isActive: true },
      }),
    ),
  );
  process.stdout.write("Demo center and SaaS plans seeded (existing data unchanged).\n");
}
void seed().finally(() => prisma.$disconnect());
