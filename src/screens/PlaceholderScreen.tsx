interface PlaceholderScreenProps {
  readonly title: string;
  readonly description: string;
  readonly actionLabel?: string;
  readonly onAction?: () => void;
}

export function PlaceholderScreen({
  title,
  description,
  actionLabel,
  onAction,
}: PlaceholderScreenProps) {
  return (
    <section className="card placeholder-card">
      <h1>{title}</h1>
      <p>{description}</p>
      {actionLabel && onAction && (
        <button type="button" className="btn btn-primary" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </section>
  );
}
