import { PRODUCT } from '@stowly/config';

export default function NoAccess() {
  return (
    <main className="mx-auto max-w-md p-8">
      <h1 className="text-xl font-semibold">You&apos;re signed in</h1>
      <p className="mt-2 text-stone-600">Your account isn&apos;t part of a storage business on {PRODUCT.name} yet. Ask an owner to add you.</p>
    </main>
  );
}
