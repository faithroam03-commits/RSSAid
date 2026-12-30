import {
  parse,
  defaultTreeAdapter,
  type DefaultTreeAdapterTypes,
} from "parse5";

type HtmlNode = DefaultTreeAdapterTypes.Node;
export type HtmlElement = DefaultTreeAdapterTypes.Element;

export function htmlAttr(
  element: HtmlElement | undefined,
  name: string,
): string | undefined {
  return element?.attrs.find(
    (attribute) =>
      attribute.name === name &&
      !attribute.namespace,
  )?.value;
}

function childNodes(
  node: HtmlNode,
  includeTemplate = false,
): readonly HtmlNode[] {
  if (
    includeTemplate &&
    "content" in node &&
    node.tagName === "template"
  ) {
    return node.content.childNodes;
  }

  return "childNodes" in node
    ? node.childNodes
    : [];
}

export function htmlText(
  root: HtmlNode | undefined,
  formatTweet = false,
): string {
  if (!root) return "";

  const chunks: string[] = [];

  const stack: Array<{
    node: HtmlNode;
    format: boolean;
  }> = [{
    node: root,
    format: formatTweet,
  }];

  while (stack.length > 0) {
    const { node, format } = stack.pop()!;

    if (
      defaultTreeAdapter.isTextNode(node)
    ) {
      chunks.push(node.value);
      continue;
    }


    if (
      defaultTreeAdapter.isElementNode(node)
    ) {
      if (format && node.tagName === "br") {
        chunks.push(" ");
        continue;
      }

      if (
        format &&
        node.tagName === "a" &&
        /^(?:https?:\/\/)?pic\.(?:twitter|x)\.com\//i.test(
          htmlText(node).trim(),
        )
      ) {
        continue;
      }

    }

    const childFormat =
      format &&
      !(
        defaultTreeAdapter.isElementNode(node) &&
        node.tagName === "template"
      );

    const children = childNodes(node, true);

    for (
      let i = children.length - 1;
      i >= 0;
      i--
    ) {
      stack.push({
        node: children[i],
        format: childFormat,
      });
    }
  }

  return chunks.join("");
}

export function parseMetadataHtml(html: string) {
  const root = parse(html);

  const all: HtmlElement[] = [];

  let tweetParagraph: HtmlElement | undefined;

  const stack: Array<{
    node: HtmlNode;
    inTweet: boolean;
  }> = [{
    node: root,
    inTweet: false,
  }];

  while (stack.length > 0) {
    const { node, inTweet } = stack.pop()!;

    let childInTweet = inTweet;

    if (
      defaultTreeAdapter.isElementNode(node)
    ) {
      all.push(node);

      if (
        !tweetParagraph &&
        inTweet &&
        node.tagName === "p"
      ) {
        tweetParagraph = node;
      }

      if (
        node.tagName === "blockquote" &&
        (htmlAttr(node, "class") ?? "")
          .split(/[\t\n\f\r ]+/)
          .includes("twitter-tweet")
      ) {
        childInTweet = true;
      }
    }

    const children = childNodes(node, true);

    for (
      let i = children.length - 1;
      i >= 0;
      i--
    ) {
      stack.push({
        node: children[i],
        inTweet: childInTweet,
      });
    }
  }

  function* elements(
    tag?: string,
    attribute?: string,
  ): Generator<HtmlElement> {
    for (const element of all) {
      if (tag && element.tagName !== tag) {
        continue;
      }

      if (
        attribute &&
        htmlAttr(element, attribute) === undefined
      ) {
        continue;
      }

      yield element;
    }
  }

  function first(
    tag: string,
    attribute?: string,
    value?: string,
    ignoreCase = false,
  ): HtmlElement | undefined {
    for (const element of elements(tag, attribute)) {
      if (value === undefined) {
        return element;
      }

      const current = htmlAttr(
        element,
        attribute!,
      );

      if (
        ignoreCase
          ? current?.toLowerCase() === value.toLowerCase()
          : current === value
      ) {
        return element;
      }
    }

    return undefined;
  }

  function tweetTitle(): string | null {
    const title = htmlText(tweetParagraph, true)
      .replace(/\s+/g, " ")
      .trim();

    return title
      ? title.slice(0, 300)
      : null;
  }

  return {
    elements,
    first,
    tweetTitle,
  };
}
