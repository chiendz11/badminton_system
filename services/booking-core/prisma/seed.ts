import "dotenv/config";
import { DayType, PrismaClient, type SubscriptionBillingCycle } from "../generated/client";

const prisma = new PrismaClient();
export const CENTER_ID = "11111111-1111-4111-8111-111111111111";

interface SeedCenterInput {
  id: string;
  name: string;
  address: string;
  phone: string;
  managerId: string;
  description: string;
  facilities: string[];
  googleMapUrl: string;
  latitude: number;
  longitude: number;
  slotGranularity: 30 | 60;
  logoFileId: string;
  imageFileIds: string[];
  courtPrefix: string;
  courtCount: number;
  courtSurface: string;
  bankBin: string;
  bankAccountNo: string;
  bankAccountName: string;
  planCode: string;
  pricing: Array<{
    dayType: DayType;
    startMinute: number;
    endMinute: number;
    pricePerHour: number;
  }>;
}

const DEMO_PLANS: Array<{
  code: string;
  name: string;
  description: string;
  billingCycle: SubscriptionBillingCycle;
  priceVnd: number;
  durationDays: number;
  maxCourts: number | null;
}> = [
  {
    code: "TRIAL_14",
    name: "Dùng thử 14 ngày",
    description: "Trải nghiệm đầy đủ quản lý lịch sân, quầy và VietQR.",
    billingCycle: "TRIAL",
    priceVnd: 0,
    durationDays: 14,
    maxCourts: 10,
  },
  {
    code: "MONTHLY_STANDARD",
    name: "Gói Tháng Tiêu Chuẩn",
    description: "Phí SaaS cố định theo tháng, không thu hoa hồng trên từng đơn đặt sân.",
    billingCycle: "MONTHLY",
    priceVnd: 500_000,
    durationDays: 30,
    maxCourts: 20,
  },
  {
    code: "QUARTERLY_PRO",
    name: "Gói Quý Tiết Kiệm",
    description: "Tiết kiệm 10% cho cụm sân hoạt động ổn định, hỗ trợ đa nhân viên.",
    billingCycle: "QUARTERLY",
    priceVnd: 1_350_000,
    durationDays: 90,
    maxCourts: 40,
  },
  {
    code: "YEARLY_PRO",
    name: "Gói Năm Doanh Nghiệp",
    description: "Tiết kiệm 20%, ưu tiên mở thêm chi nhánh và tích hợp PayOS tự động.",
    billingCycle: "YEARLY",
    priceVnd: 4_800_000,
    durationDays: 365,
    maxCourts: null,
  },
];

const DEMO_CENTERS: SeedCenterInput[] = [
  {
    id: CENTER_ID,
    name: "Cầu Lông Xanh — Cầu Giấy",
    address: "18 Duy Tân, Cầu Giấy, Hà Nội",
    phone: "0901234567",
    managerId: "demo-manager",
    description:
      "Cụm sân thảm tiêu chuẩn trong nhà, trần cao thoáng mát, ánh sáng chống chói ngay trung tâm Cầu Giấy.",
    facilities: ["Bãi đỗ xe", "Phòng thay đồ", "Nước uống", "Sân thảm", "Wifi miễn phí"],
    googleMapUrl: "https://maps.google.com/maps?q=21.0315,105.7832&t=&z=15&ie=UTF8&iwloc=&output=embed",
    latitude: 21.0315,
    longitude: 105.7832,
    slotGranularity: 60,
    logoFileId: "/images/partners/yonex.jpg",
    imageFileIds: ["/images/center1.jpg", "/images/center1-1.jpg", "/images/center1-2.jpg"],
    courtPrefix: "22222222-2222-4222-8222-22222222221",
    courtCount: 4,
    courtSurface: "thảm",
    bankBin: "970422",
    bankAccountNo: "090123456789",
    bankAccountName: "CLB CAU LONG XANH",
    planCode: "MONTHLY_STANDARD",
    pricing: [
      { dayType: DayType.WEEKDAY, startMinute: 300, endMinute: 1020, pricePerHour: 80000 },
      { dayType: DayType.WEEKDAY, startMinute: 1020, endMinute: 1440, pricePerHour: 120000 },
      { dayType: DayType.WEEKEND, startMinute: 300, endMinute: 1440, pricePerHour: 130000 },
    ],
  },
  {
    id: "11111111-1111-4111-8111-111111111112",
    name: "Sân Cầu Lông Victory — Thanh Xuân",
    address: "85 Lê Văn Lương, Thanh Xuân, Hà Nội",
    phone: "0912345678",
    managerId: "demo-manager",
    description:
      "6 sân thảm Yonex mới 100%, hỗ trợ đặt linh hoạt theo bước nhảy 30 phút, có quầy POS nước và đan vợt.",
    facilities: ["Bãi đỗ ô tô", "Quầy POS & Nước", "Căng vợt lấy ngay", "Điều hòa", "Sân thảm Yonex"],
    googleMapUrl: "https://maps.google.com/maps?q=21.0056,105.8027&t=&z=15&ie=UTF8&iwloc=&output=embed",
    latitude: 21.0056,
    longitude: 105.8027,
    slotGranularity: 30,
    logoFileId: "/images/partners/victor.png",
    imageFileIds: [
      "/images/center2.jpg",
      "/images/center2-1.jpg",
      "/images/center2-2.jpg",
      "/images/center2-3.jpg",
    ],
    courtPrefix: "22222222-2222-4222-8222-22222222222",
    courtCount: 6,
    courtSurface: "thảm Yonex",
    bankBin: "970436",
    bankAccountNo: "1029384756",
    bankAccountName: "VICTORY BADMINTON",
    planCode: "QUARTERLY_PRO",
    pricing: [
      { dayType: DayType.WEEKDAY, startMinute: 300, endMinute: 960, pricePerHour: 90000 },
      { dayType: DayType.WEEKDAY, startMinute: 960, endMinute: 1440, pricePerHour: 140000 },
      { dayType: DayType.WEEKEND, startMinute: 300, endMinute: 1440, pricePerHour: 150000 },
    ],
  },
  {
    id: "11111111-1111-4111-8111-111111111113",
    name: "Nhà Thi Đấu Cầu Lông Hoàng Mai",
    address: "120 Linh Đàm, Hoàng Mai, Hà Nội",
    phone: "0923456789",
    managerId: "demo-manager",
    description:
      "Nhà thi đấu trần cao 12m chuẩn tổ chức giải phong trào, khán đài rộng, 5 sân thảm đạt chuẩn thi đấu.",
    facilities: ["Khán đài giải đấu", "Bãi đỗ xe rộng", "Tắm nóng lạnh", "Cho thuê vợt", "Sân thảm"],
    googleMapUrl: "https://maps.google.com/maps?q=20.9675,105.8342&t=&z=15&ie=UTF8&iwloc=&output=embed",
    latitude: 20.9675,
    longitude: 105.8342,
    slotGranularity: 60,
    logoFileId: "/images/partners/lining.png",
    imageFileIds: [
      "/images/center3.jpg",
      "/images/center3-1.jpg",
      "/images/center3-2.jpg",
      "/images/center3-3.jpg",
    ],
    courtPrefix: "22222222-2222-4222-8222-22222222223",
    courtCount: 5,
    courtSurface: "thảm thi đấu",
    bankBin: "970407",
    bankAccountNo: "1903344556677",
    bankAccountName: "NTD CAU LONG HOANG MAI",
    planCode: "MONTHLY_STANDARD",
    pricing: [
      { dayType: DayType.WEEKDAY, startMinute: 300, endMinute: 1020, pricePerHour: 75000 },
      { dayType: DayType.WEEKDAY, startMinute: 1020, endMinute: 1440, pricePerHour: 115000 },
      { dayType: DayType.WEEKEND, startMinute: 300, endMinute: 1440, pricePerHour: 125000 },
    ],
  },
  {
    id: "11111111-1111-4111-8111-111111111114",
    name: "CLB Cầu Lông Hồ Tây Arena",
    address: "42 Xuân Diệu, Tây Hồ, Hà Nội",
    phone: "0934567890",
    managerId: "demo-manager",
    description:
      "Không gian thể thao cao cấp ven Hồ Tây, thảm chống trượt 5mm, khu vực nghỉ chờ và đồ uống thể thao.",
    facilities: ["Khu VIP lounge", "Tủ đồ cá nhân", "Nước điện giải", "Wifi tốc độ cao", "Sân thảm 5mm"],
    googleMapUrl: "https://maps.google.com/maps?q=21.0619,105.8266&t=&z=15&ie=UTF8&iwloc=&output=embed",
    latitude: 21.0619,
    longitude: 105.8266,
    slotGranularity: 60,
    logoFileId: "/images/partners/yonex.jpg",
    imageFileIds: ["/images/center4.webp", "/images/center4-1.jpg", "/images/center4-2.jpg"],
    courtPrefix: "22222222-2222-4222-8222-22222222224",
    courtCount: 4,
    courtSurface: "thảm 5mm",
    bankBin: "970418",
    bankAccountNo: "2151000889900",
    bankAccountName: "HO TAY ARENA CLUB",
    planCode: "YEARLY_PRO",
    pricing: [
      { dayType: DayType.WEEKDAY, startMinute: 300, endMinute: 1020, pricePerHour: 100000 },
      { dayType: DayType.WEEKDAY, startMinute: 1020, endMinute: 1440, pricePerHour: 160000 },
      { dayType: DayType.WEEKEND, startMinute: 300, endMinute: 1440, pricePerHour: 170000 },
    ],
  },
];

async function seed() {
  const plansByCode = new Map<string, { id: string; durationDays: number }>();
  for (const plan of DEMO_PLANS) {
    const savedPlan = await prisma.subscriptionPlan.upsert({
      where: { code: plan.code },
      update: {},
      create: { ...plan, isActive: true },
    });
    plansByCode.set(savedPlan.code, { id: savedPlan.id, durationDays: savedPlan.durationDays });
  }

  const now = new Date();
  for (const item of DEMO_CENTERS) {
    const existing = await prisma.center.findUnique({
      where: { id: item.id },
      select: {
        id: true,
        imageFileIds: true,
        logoFileId: true,
        latitude: true,
        longitude: true,
        googleMapUrl: true,
      },
    });

    await prisma.center.upsert({
      where: { id: item.id },
      update: {
        ...(existing && existing.imageFileIds.length === 0 ? { imageFileIds: item.imageFileIds } : {}),
        ...(existing && !existing.logoFileId ? { logoFileId: item.logoFileId } : {}),
        ...(existing && existing.latitude == null ? { latitude: item.latitude } : {}),
        ...(existing && existing.longitude == null ? { longitude: item.longitude } : {}),
        ...(existing && !existing.googleMapUrl ? { googleMapUrl: item.googleMapUrl } : {}),
        slotGranularity: item.slotGranularity,
      },
      create: {
        id: item.id,
        name: item.name,
        address: item.address,
        phone: item.phone,
        managerId: item.managerId,
        description: item.description,
        facilities: item.facilities,
        googleMapUrl: item.googleMapUrl,
        latitude: item.latitude,
        longitude: item.longitude,
        slotGranularity: item.slotGranularity,
        logoFileId: item.logoFileId,
        imageFileIds: item.imageFileIds,
        isActive: true,
      },
    });

    for (let n = 1; n <= item.courtCount; n++) {
      const courtName = `Sân ${n}`;
      await prisma.court.upsert({
        where: { centerId_name: { centerId: item.id, name: courtName } },
        update: {},
        create: {
          id: `${item.courtPrefix}${n}`,
          centerId: item.id,
          name: courtName,
          surface: item.courtSurface,
          isActive: true,
        },
      });
    }

    for (const band of item.pricing) {
      await prisma.pricingBand.upsert({
        where: {
          centerId_dayType_startMinute: {
            centerId: item.id,
            dayType: band.dayType,
            startMinute: band.startMinute,
          },
        },
        update: {},
        create: {
          centerId: item.id,
          dayType: band.dayType,
          startMinute: band.startMinute,
          endMinute: band.endMinute,
          pricePerHour: band.pricePerHour,
        },
      });
    }

    await prisma.centerPaymentConfig.upsert({
      where: { centerId: item.id },
      update: {},
      create: {
        centerId: item.id,
        mode: "VIETQR_MANUAL",
        bankBin: item.bankBin,
        bankAccountNo: item.bankAccountNo,
        bankAccountName: item.bankAccountName,
      },
    });

    const plan = plansByCode.get(item.planCode);
    if (plan) {
      const endsAt = new Date(now.getTime() + plan.durationDays * 86_400_000);
      const graceEndsAt = new Date(endsAt.getTime() + 7 * 86_400_000);
      await prisma.centerSubscription.upsert({
        where: { centerId: item.id },
        update: {},
        create: {
          centerId: item.id,
          planId: plan.id,
          status: "ACTIVE",
          startsAt: now,
          endsAt,
          graceEndsAt,
        },
      });
    }
  }

  process.stdout.write(`Seeded ${DEMO_CENTERS.length} demo centers and ${DEMO_PLANS.length} SaaS plans cleanly.\n`);
}

void seed().finally(() => prisma.$disconnect());
