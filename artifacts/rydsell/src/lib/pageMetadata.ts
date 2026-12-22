import { useEffect } from "react";

interface PageMetadata {
  title: string;
  description: string;
  url: string;
}

function setMeta(selector: string, attribute: "name" | "property", key: string, content: string) {
  let tag = document.head.querySelector<HTMLMetaElement>(selector);
  let created = false;
  const previousContent = tag?.content;
  if (!tag) {
    tag = document.createElement("meta");
    tag.setAttribute(attribute, key);
    document.head.appendChild(tag);
    created = true;
  }
  tag.content = content;
  return () => {
    if (created) tag?.remove();
    else if (tag && previousContent !== undefined) tag.content = previousContent;
  };
}

export function usePageMetadata({ title, description, url }: PageMetadata): void {
  useEffect(() => {
    const previousTitle = document.title;
    document.title = title;
    const cleanups = [
      setMeta('meta[name="description"]', "name", "description", description),
      setMeta('meta[property="og:title"]', "property", "og:title", title),
      setMeta('meta[property="og:description"]', "property", "og:description", description),
      setMeta('meta[property="og:url"]', "property", "og:url", url),
      setMeta('meta[name="twitter:title"]', "name", "twitter:title", title),
      setMeta('meta[name="twitter:description"]', "name", "twitter:description", description),
    ];
    return () => {
      document.title = previousTitle;
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [description, title, url]);
}
