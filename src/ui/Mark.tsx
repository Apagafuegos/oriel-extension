/** The logo: three window panes. The colors come from where it stands, see `.mark` in `base.css`. */
export function Mark() {
  return (
    <svg class="mark" viewBox="0 0 32 32" aria-hidden="true">
      <path class="mark-side" d="M2 10 10.3 5v22L2 22zM30 10 21.7 5v22l8.3-5z" />
      <path class="mark-middle" d="M12.2 4.2h7.6v23.6h-7.6z" />
    </svg>
  );
}
