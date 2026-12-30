import { z } from 'zod';

export const verifyPaymentBody = z
  .object({
    razorpayOrderId: z.string().trim().min(1).max(100),
    razorpayPaymentId: z.string().trim().min(1).max(100),
    razorpaySignature: z.string().regex(/^[0-9a-f]{64}$/i),
  })
  .strict();
