const explanations = {
  conversion: {
    title: 'Unit conversion formula',
    formula: 'Base quantity = number of packs × base units per pack',
    example: '3 bundles × 10 pieces per bundle = 30 pieces.',
    note: 'Use the pack size for this item. Enter only the unit code in the conversion field.',
  },
  opening: {
    title: 'Opening value formula',
    formula: 'Opening value = quantity in base units × unit cost in cents',
    example: '2 pieces × 500 cents per piece = 1,000 cents (KES 10.00).',
    note: 'Round the total to the nearest cent. Half a cent rounds up. Enter the cost of one base unit.',
  },
  fifo: {
    title: 'FIFO cost formula',
    formula: 'Cost issued = sum of the decreases in layer value',
    example:
      'Issue 12 pieces from 10 at KES 1 and 10 at KES 2. The oldest 10 go first. (10 × 1) + (2 × 2) = KES 14. The remaining 8 are worth KES 16.',
    note: 'For each layer, subtract the remaining value from the previous value. Stock value is the sum of the recorded remaining values across all layers, including other pages.',
  },
};

export function FormulaHelp({ kind }: { kind: keyof typeof explanations }) {
  const { title, formula, example, note } = explanations[kind];
  return (
    <details className="mb-3 text-sm text-slate-700">
      <summary className="w-fit cursor-pointer rounded font-medium text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2">
        {title}
      </summary>
      <div className="mt-2 space-y-1 rounded-lg bg-slate-50 p-3">
        <p className="font-medium">{formula}</p>
        <p>
          <strong>Example</strong> — {example}
        </p>
        <p>{note}</p>
      </div>
    </details>
  );
}
