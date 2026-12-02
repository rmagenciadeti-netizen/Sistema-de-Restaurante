'use client';

import { useParams } from 'next/navigation';
import { Storefront } from '../../../components/storefront/storefront';

// Public virtual store of a restaurant: /loja/<slug>. Everything lives in components/storefront (shared with the QR menu of the tables).
export default function StorePage() {
  const { slug } = useParams<{ slug: string }>();
  return <Storefront key={slug} source={{ kind: 'STORE', slug }} />;
}
