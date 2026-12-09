export function useContextualCardLink() {
  const route = useRoute()

  return (key: string) => route.path.startsWith('/projects/')
    ? { path: route.path, query: { ...route.query, card: key } }
    : `/cards/${key}`
}
