export function Messages({ error, notice }) {
  return (
    <>
      {error && <div className="banner error" role="alert">{error}</div>}
      {notice && <div className="banner success" role="status">{notice}</div>}
    </>
  );
}
