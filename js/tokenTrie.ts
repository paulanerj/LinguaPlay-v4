/**
 * PURPOSE: High-performance prefix tree for string segmentation.
 * WHY THIS EXISTS: Enables real-time compound word recognition in subtitles.
 * CONTRACT:
 *   - Input: Dictionary keys (strings).
 *   - Output: Segmented arrays of tokens.
 * INVARIANTS:
 *   - Max Match algorithm (Greedy).
 *   - Case sensitivity preserved for CJK.
 */

class TrieNode {
  children: Map<string, TrieNode> | null = null;
  isEndOfWord: boolean = false;
}

export class TokenTrie {
  private root: TrieNode = new TrieNode();

  /**
   * PURPOSE: Insert a word into the trie.
   * SAFE TO CHANGE: Internal node structure.
   */
  insert(word: string) {
    let node = this.root;
    for (let i = 0; i < word.length; i++) {
      const char = word[i];
      if (!node.children) {
        node.children = new Map();
      }
      let next = node.children.get(char);
      if (!next) {
        next = new TrieNode();
        node.children.set(char, next);
      }
      node = next;
    }
    node.isEndOfWord = true;
  }

  /**
   * FROZEN: Max Match Segmentation Logic.
   * WHY FROZEN: Core stability of the learning surface depends on predictable segmentation.
   * CONTRACT:
   *   - Input: Raw string.
   *   - Output: Array of strings (tokens).
   */
  segment(text: string): string[] {
    const tokens: string[] = [];
    let i = 0;
    const len = text.length;
    while (i < len) {
      let longestMatchLen = 0;
      let node: TrieNode | undefined = this.root;

      for (let j = i; j < len; j++) {
        const children = node.children;
        if (!children) break;
        const next = children.get(text[j]);
        if (next) {
          node = next;
          if (node.isEndOfWord) {
            longestMatchLen = j - i + 1;
          }
        } else {
          break;
        }
      }

      if (longestMatchLen > 0) {
        tokens.push(text.slice(i, i + longestMatchLen));
        i += longestMatchLen;
      } else {
        // Fallback to single character if no match found
        const char = text[i];
        const code = char.charCodeAt(0);
        const isChinese = code >= 0x4e00 && code <= 0x9fa5;

        // Pass 4: Fallback strategy - prefer 2-character chunks over single characters when plausible
        if (isChinese && i + 1 < len) {
          const nextCode = text.charCodeAt(i + 1);
          if (nextCode >= 0x4e00 && nextCode <= 0x9fa5) {
            tokens.push(text.slice(i, i + 2));
            i += 2;
            continue;
          }
        }

        tokens.push(char);
        i++;
      }
    }
    return tokens;
  }

  /**
   * PURPOSE: Clear and rebuild the trie.
   * SIDE EFFECTS: Replaces the root node.
   */
  clear() {
    this.root = new TrieNode();
  }

  /**
   * PURPOSE: Count total nodes in the trie.
   */
  getNodeCount(): number {
    let count = 0;
    const stack: TrieNode[] = [this.root];
    while (stack.length > 0) {
      const node = stack.pop()!;
      count++;
      if (node.children) {
        node.children.forEach((child) => stack.push(child));
      }
    }
    return count;
  }
}

export const tokenTrie = new TokenTrie();
