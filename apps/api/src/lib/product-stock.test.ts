import test from 'node:test';
import assert from 'node:assert/strict';
import { Prisma, ProductStockOrigin } from '@prisma/client';
import {
  channelWhere,
  distributionChannelForOrder,
  evaluateStockState,
  isProductAvailableOnChannel,
  originForChannel,
} from './product-stock';

test('four independent distribution channels: toggling one never affects the others', () => {
  const base = {
    availableDigitalMenu: true,
    availableVirtualStore: true,
    availableWhatsappAi: true,
    availablePosTerminal: true,
    localOnly: false,
    isComponent: false,
  };
  assert.equal(isProductAvailableOnChannel(base, 'DIGITAL_MENU'), true);
  assert.equal(isProductAvailableOnChannel(base, 'VIRTUAL_STORE'), true);
  assert.equal(isProductAvailableOnChannel(base, 'WHATSAPP_AI'), true);
  assert.equal(isProductAvailableOnChannel(base, 'POS_TERMINAL'), true);

  // Turning off only Loja Virtual keeps the other three active.
  const noStore = { ...base, availableVirtualStore: false };
  assert.deepEqual(
    [
      isProductAvailableOnChannel(noStore, 'DIGITAL_MENU'),
      isProductAvailableOnChannel(noStore, 'VIRTUAL_STORE'),
      isProductAvailableOnChannel(noStore, 'WHATSAPP_AI'),
      isProductAvailableOnChannel(noStore, 'POS_TERMINAL'),
    ],
    [true, false, true, true],
  );

  // Only POS active.
  const onlyPos = { ...base, availableDigitalMenu: false, availableVirtualStore: false, availableWhatsappAi: false, availablePosTerminal: true };
  assert.deepEqual(
    [
      isProductAvailableOnChannel(onlyPos, 'DIGITAL_MENU'),
      isProductAvailableOnChannel(onlyPos, 'VIRTUAL_STORE'),
      isProductAvailableOnChannel(onlyPos, 'WHATSAPP_AI'),
      isProductAvailableOnChannel(onlyPos, 'POS_TERMINAL'),
    ],
    [false, false, false, true],
  );

  // Legacy localOnly stays respected on online channels while keeping venue channels open.
  const legacyLocal = { ...base, localOnly: true };
  assert.equal(isProductAvailableOnChannel(legacyLocal, 'VIRTUAL_STORE'), false);
  assert.equal(isProductAvailableOnChannel(legacyLocal, 'WHATSAPP_AI'), false);
  assert.equal(isProductAvailableOnChannel(legacyLocal, 'DIGITAL_MENU'), true);
  assert.equal(isProductAvailableOnChannel(legacyLocal, 'POS_TERMINAL'), true);
});

test('channelWhere and origin mapping map every channel deterministically', () => {
  assert.deepEqual(channelWhere('DIGITAL_MENU'), { availableDigitalMenu: true, isComponent: false });
  assert.deepEqual(channelWhere('VIRTUAL_STORE'), { availableVirtualStore: true, localOnly: false, isComponent: false });
  assert.deepEqual(channelWhere('WHATSAPP_AI'), { availableWhatsappAi: true, localOnly: false, isComponent: false });
  assert.deepEqual(channelWhere('POS_TERMINAL'), { availablePosTerminal: true });

  assert.equal(originForChannel('DIGITAL_MENU'), ProductStockOrigin.DIGITAL_MENU);
  assert.equal(originForChannel('VIRTUAL_STORE'), ProductStockOrigin.VIRTUAL_STORE);
  assert.equal(originForChannel('WHATSAPP_AI'), ProductStockOrigin.WHATSAPP_AI);
  assert.equal(originForChannel('POS_TERMINAL'), ProductStockOrigin.POS_TERMINAL);
  assert.equal(distributionChannelForOrder('POS'), 'POS_TERMINAL');
  assert.equal(distributionChannelForOrder('TABLE'), 'DIGITAL_MENU');
  assert.equal(distributionChannelForOrder('WHATSAPP'), 'WHATSAPP_AI');
  assert.equal(distributionChannelForOrder('DELIVERY'), 'VIRTUAL_STORE');
});

test('evaluateStockState classifies uncontrolled, healthy, minimum/low and zeroed balances', () => {
  assert.deepEqual(evaluateStockState(false, new Prisma.Decimal(0), new Prisma.Decimal(5)), {
    available: true, zeroed: false, belowMin: false, quantity: 0, minimum: 5,
  });
  assert.deepEqual(evaluateStockState(true, new Prisma.Decimal(100), new Prisma.Decimal(10)), {
    available: true, zeroed: false, belowMin: false, quantity: 100, minimum: 10,
  });
  assert.deepEqual(evaluateStockState(true, new Prisma.Decimal(10), new Prisma.Decimal(10)), {
    available: true, zeroed: false, belowMin: true, quantity: 10, minimum: 10,
  });
  assert.deepEqual(evaluateStockState(true, new Prisma.Decimal(0), new Prisma.Decimal(10)), {
    available: false, zeroed: true, belowMin: false, quantity: 0, minimum: 10,
  });
});
