'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** / → /programs (client-side, so it works in the static export). */
export default function HomePage() {
  const router = useRouter();
  useEffect(() => router.replace('/programs/'), [router]);
  return null;
}
