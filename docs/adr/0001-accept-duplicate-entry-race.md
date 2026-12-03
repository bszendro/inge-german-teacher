# Accept that one meaning can end up as two entries

Lookup and grading both read a lemma's existing entries, wait for `resolveMeaning`, then write. If both handle the same new meaning at once (for example, I look up a word while the batch where I missed it is still being graded), two entries are created. We accept this and add no lock: Inge has one user, who is unlikely to do that within those few seconds. Revisit if duplicate entries actually show up.
