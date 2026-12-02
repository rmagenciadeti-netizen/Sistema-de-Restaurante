-- Payment methods of the digital menu (virtual store). Additive and nullable (or defaulted), so nothing that exists changes.
-- The method the restaurant configures gets what the digital menu needs (where it is offered, a message for the customer, the Pix key); the order keeps what the customer chose
-- (and the change to bring); the payment keeps the name of the method it was received with.

-- AlterTable
ALTER TABLE "PaymentMethodConfig" ADD COLUMN     "pixKey" TEXT,
ADD COLUMN     "storeDelivery" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "storeNote" TEXT,
ADD COLUMN     "storePickup" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "paymentChangeFor" DECIMAL(12,2),
ADD COLUMN     "paymentEquivalent" "PaymentMethod",
ADD COLUMN     "paymentLabel" TEXT,
ADD COLUMN     "paymentMethodId" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "methodLabel" TEXT;
