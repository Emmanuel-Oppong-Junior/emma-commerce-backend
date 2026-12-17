import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

/** Bumped when the shape of the export changes, so a reader can tell versions apart. */
export const DATA_EXPORT_FORMAT_VERSION = 1;

/**
 * What the store holds about the caller (P10-K.5, Ghana Data Protection Act 2012 right of access), as one JSON
 * document. Every read is scoped to the caller's user id. Left out: secrets and hashes (password, MFA, tokens), staff
 * internal notes and moderation reasons, fraud signals, costs and the audit log.
 */
@Injectable()
export class DataExportService {
  constructor(private readonly prisma: PrismaService) {}

  async exportFor(userId: string, now: Date): Promise<Record<string, unknown>> {
    const db = this.prisma;
    const account = await db.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        pendingEmail: true,
        name: true,
        phoneNumber: true,
        phoneVerifiedAt: true,
        emailVerifiedAt: true,
        profilePicture: true,
        referralCode: true,
        mfaEnabledAt: true,
        createdAt: true,
        lastLoginAt: true,
        authProvider: { select: { provider: true, createdAt: true } },
        customerGroups: { select: { group: { select: { name: true } }, createdAt: true } },
      },
    });
    if (!account) throw new NotFoundException('User not found');

    const [
      addresses,
      orders,
      returns,
      reviews,
      questions,
      loyaltyAccount,
      loyaltyTransactions,
      referralsMade,
      referredBy,
      preferences,
      consentHistory,
      cart,
      savedForLater,
      wishlist,
      recentlyViewed,
    ] = await Promise.all([
      db.address.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          recipientName: true,
          phone: true,
          region: true,
          street: true,
          city: true,
          area: true,
          landmark: true,
          ghanaPostGps: true,
          latitude: true,
          longitude: true,
          zipCode: true,
          country: true,
          createdAt: true,
        },
      }),
      db.order.findMany({
        where: { userId, deleted: false },
        orderBy: { createdAt: 'asc' },
        select: {
          orderNumber: true,
          status: true,
          createdAt: true,
          fulfillmentType: true,
          paymentMethod: true,
          currency: true,
          subtotal: true,
          discountTotal: true,
          taxTotal: true,
          shippingTotal: true,
          grandTotal: true,
          loyaltyPointsRedeemed: true,
          contactName: true,
          contactEmail: true,
          contactPhone: true,
          codPhone: true,
          shippingAddressSnapshot: true,
          pickupLocationSnapshot: true,
          deliveryDate: true,
          items: {
            orderBy: { createdAt: 'asc' },
            select: {
              productName: true,
              sku: true,
              optionValues: true,
              quantity: true,
              unitListPrice: true,
              unitDiscount: true,
              lineTotal: true,
            },
          },
          paymentIntent: {
            select: {
              attempts: {
                where: { deleted: false },
                orderBy: { createdAt: 'asc' },
                select: {
                  provider: true,
                  channel: true,
                  reference: true,
                  amount: true,
                  currency: true,
                  status: true,
                  createdAt: true,
                  refunds: {
                    orderBy: { createdAt: 'asc' },
                    select: { amount: true, currency: true, status: true, reason: true, method: true, createdAt: true },
                  },
                },
              },
            },
          },
        },
      }),
      db.returnRequest.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          order: { select: { orderNumber: true } },
          status: true,
          resolution: true,
          reason: true,
          rejectionReason: true,
          refundAmount: true,
          createdAt: true,
          lines: {
            select: {
              orderItem: { select: { productName: true } },
              quantity: true,
              reason: true,
              note: true,
              receivedQuantity: true,
            },
          },
        },
      }),
      db.review.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          product: { select: { name: true } },
          score: true,
          title: true,
          comment: true,
          status: true,
          verifiedPurchase: true,
          reply: true,
          createdAt: true,
          editedAt: true,
          photos: { select: { url: true } },
        },
      }),
      db.productQuestion.findMany({
        where: { userId },
        orderBy: { createdAt: 'asc' },
        select: {
          product: { select: { name: true } },
          body: true,
          answer: true,
          status: true,
          createdAt: true,
          answeredAt: true,
        },
      }),
      db.loyaltyAccount.findUnique({ where: { userId }, select: { balance: true, debt: true } }),
      db.loyaltyTransaction.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { type: true, points: true, debtChange: true, reason: true, createdAt: true },
      }),
      db.referral.findMany({
        where: { referrerId: userId },
        orderBy: { createdAt: 'asc' },
        select: { status: true, referrerPoints: true, createdAt: true, rewardedAt: true, reversedAt: true },
      }),
      db.referral.findUnique({
        where: { refereeId: userId },
        select: { status: true, refereePoints: true, createdAt: true, rewardedAt: true, reversedAt: true },
      }),
      db.notificationPreference.findMany({
        where: { userId },
        select: { category: true, channel: true, enabled: true, updatedAt: true },
      }),
      db.consentEvent.findMany({
        where: { userId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: { category: true, channel: true, action: true, source: true, createdAt: true },
      }),
      db.cart.findUnique({
        where: { userId },
        select: {
          items: {
            select: { quantity: true, variant: { select: { sku: true, product: { select: { name: true } } } } },
          },
        },
      }),
      db.savedCartItem.findMany({
        where: { userId },
        select: {
          quantity: true,
          createdAt: true,
          variant: { select: { sku: true, product: { select: { name: true } } } },
        },
      }),
      db.wishList.findUnique({ where: { userId }, select: { products: { select: { name: true } } } }),
      db.recentlyViewedProduct.findMany({
        where: { userId },
        orderBy: { viewedAt: 'desc' },
        select: { viewedAt: true, product: { select: { name: true } } },
      }),
    ]);
    const supportThreads = await db.supportThread.findMany({
      where: { customerId: userId },
      orderBy: { createdAt: 'asc' },
      select: {
        subject: true,
        status: true,
        createdAt: true,
        closedAt: true,
        order: { select: { orderNumber: true } },
        messages: {
          orderBy: { createdAt: 'asc' },
          select: { authorType: true, staffDisplayName: true, body: true, createdAt: true },
        },
      },
    });

    const { authProvider, customerGroups, ...profile } = account;
    const document = {
      formatVersion: DATA_EXPORT_FORMAT_VERSION,
      exportedAt: now,
      account: {
        ...profile,
        signInProviders: authProvider,
        customerGroups: customerGroups.map(({ group, createdAt }) => ({ name: group.name, since: createdAt })),
      },
      addresses,
      orders: orders.map(({ paymentIntent, ...order }) => ({ ...order, payments: paymentIntent?.attempts ?? [] })),
      returns: returns.map(({ order, lines, ...request }) => ({
        ...request,
        orderNumber: order.orderNumber,
        lines: lines.map(({ orderItem, ...line }) => ({ productName: orderItem.productName, ...line })),
      })),
      reviews: reviews.map(({ product, photos, ...review }) => ({
        productName: product.name,
        ...review,
        photoUrls: photos.map((photo) => photo.url),
      })),
      productQuestions: questions.map(({ product, ...question }) => ({ productName: product.name, ...question })),
      supportThreads: supportThreads.map(({ order, ...thread }) => ({
        orderNumber: order?.orderNumber ?? null,
        ...thread,
      })),
      loyalty: {
        balance: loyaltyAccount?.balance ?? 0,
        debt: loyaltyAccount?.debt ?? 0,
        transactions: loyaltyTransactions,
      },
      referrals: { made: referralsMade, referredBy },
      notificationPreferences: preferences,
      consentHistory,
      cart: (cart?.items ?? []).map(productLine),
      savedForLater: savedForLater.map(productLine),
      wishlist: (wishlist?.products ?? []).map((product) => product.name),
      recentlyViewed: recentlyViewed.map(({ product, viewedAt }) => ({ productName: product.name, viewedAt })),
    };
    // Dates become ISO strings and Decimals their exact strings.
    return JSON.parse(JSON.stringify(document)) as Record<string, unknown>;
  }
}

function productLine(line: { quantity: number; variant: { sku: string | null; product: { name: string } } }) {
  return { productName: line.variant.product.name, sku: line.variant.sku, quantity: line.quantity };
}
