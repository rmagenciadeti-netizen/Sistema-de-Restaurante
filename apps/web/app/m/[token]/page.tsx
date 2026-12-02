'use client';

import { useParams } from 'next/navigation';
import { Storefront } from '../../../components/storefront/storefront';

// QR Code of a table: /m/<token>. The same menu, prices, promotions and photos of the virtual store, with the table already identified.
export default function TableMenuPage() {
  const { token } = useParams<{ token: string }>();
  return <Storefront key={token} source={{ kind: 'TABLE', token }} />;
}
