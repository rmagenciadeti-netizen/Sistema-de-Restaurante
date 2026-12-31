export default function Loading() {
  return (
    <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6" aria-label="Carregando">
      <div className="rm-skeleton h-4 w-36" />
      <div className="rm-skeleton mt-4 h-12 w-3/4 max-w-xl" />
      <div className="rm-skeleton mt-3 h-5 w-2/3 max-w-lg" />
      <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map(item => <div key={item} className="rm-skeleton h-64 w-full" />)}
      </div>
    </div>
  );
}
