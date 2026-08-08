import { describe, expect, it } from 'vitest';
import {
  ExpressionError,
  evaluateExpression,
  resolveParameters,
  resolveText,
  type ExpressionScope,
} from '../src/index.js';

const scope: ExpressionScope = {
  json: {
    factuur: { nummer: 'F-2026-014', bedrag: 1210.5, betaald: false },
    regels: [{ omschrijving: 'Advies' }, { omschrijving: 'Uitvoering' }],
    'lastige sleutel': 'werkt',
  },
  nodes: {
    'Moneybird ophalen': { data: [{ id: 'mb-1' }] },
  },
  meta: {
    executionId: 'exec-1',
    workflowId: 'wf-1',
    tenantId: 'tenant-1',
    now: new Date('2026-08-08T10:00:00.000Z'),
  },
};

describe('Expressies', () => {
  describe('Opzoeken', () => {
    it('leest een pad met punten', () => {
      expect(evaluateExpression('$json.factuur.nummer', scope)).toBe('F-2026-014');
    });

    it('behoudt het type bij een losstaande expressie', () => {
      expect(resolveText('{{ $json.factuur.bedrag }}', scope)).toBe(1210.5);
      expect(resolveText('{{ $json.factuur.betaald }}', scope)).toBe(false);
    });

    it('voegt in als tekst zodra er iets omheen staat', () => {
      expect(resolveText('Factuur {{ $json.factuur.nummer }} van {{ $json.factuur.bedrag }} euro', scope)).toBe(
        'Factuur F-2026-014 van 1210.5 euro',
      );
    });

    it('leest lijstindexen en sleutels tussen haken', () => {
      expect(evaluateExpression('$json.regels[1].omschrijving', scope)).toBe('Uitvoering');
      expect(evaluateExpression('$json["lastige sleutel"]', scope)).toBe('werkt');
    });

    it('leest de uitvoer van een eerdere node', () => {
      expect(evaluateExpression('$node["Moneybird ophalen"].data[0].id', scope)).toBe('mb-1');
    });

    it('kent de metagegevens van de run', () => {
      expect(evaluateExpression('$now', scope)).toBe('2026-08-08T10:00:00.000Z');
      expect(evaluateExpression('$executionId', scope)).toBe('exec-1');
      expect(evaluateExpression('$tenantId', scope)).toBe('tenant-1');
    });

    it('levert undefined bij een pad dat niet bestaat', () => {
      expect(evaluateExpression('$json.factuur.bestaatniet', scope)).toBeUndefined();
      expect(evaluateExpression('$json.regels[99]', scope)).toBeUndefined();
    });

    it('maakt van een ontbrekende waarde lege tekst bij invoegen', () => {
      expect(resolveText('nummer: {{ $json.onbekend }}!', scope)).toBe('nummer: !');
    });
  });

  describe('Grenzen van de taal', () => {
    it('voert geen JavaScript uit', () => {
      // Zou dit ooit via eval lopen, dan was het resultaat 2 geweest.
      expect(() => evaluateExpression('1 + 1', scope)).toThrow(ExpressionError);
      expect(() => evaluateExpression('$json.factuur.nummer.toUpperCase()', scope)).toThrow(ExpressionError);
    });

    it('weigert toegang tot de prototypeketen', () => {
      expect(() => evaluateExpression('$json.constructor', scope)).toThrow(ExpressionError);
      expect(() => evaluateExpression('$json.__proto__', scope)).toThrow(ExpressionError);
      expect(() => evaluateExpression('$json["constructor"]', scope)).toThrow(ExpressionError);
    });

    it('leest niets dat via het prototype geërfd is', () => {
      const inherited: ExpressionScope = { ...scope, json: Object.create({ geheim: 'lek' }) as never };
      expect(evaluateExpression('$json.geheim', inherited)).toBeUndefined();
    });

    it('weigert een onbekende wortel', () => {
      expect(() => evaluateExpression('$process.env', scope)).toThrow(ExpressionError);
      expect(() => evaluateExpression('process.env', scope)).toThrow(ExpressionError);
    });

    it('meldt een node die nog geen uitvoer heeft', () => {
      expect(() => evaluateExpression('$node["Bestaat niet"].x', scope)).toThrow(/geen uitvoer/);
    });
  });

  describe('Parameters invullen', () => {
    it('werkt door geneste objecten en lijsten heen', () => {
      const resolved = resolveParameters(
        {
          method: 'POST',
          body: {
            reference: '{{ $json.factuur.nummer }}',
            amount: '{{ $json.factuur.bedrag }}',
            lines: ['{{ $json.regels[0].omschrijving }}'],
          },
        },
        scope,
      );
      expect(resolved).toEqual({
        method: 'POST',
        body: { reference: 'F-2026-014', amount: 1210.5, lines: ['Advies'] },
      });
    });

    it('laat waarden zonder expressie ongemoeid', () => {
      expect(resolveParameters({ vast: 42, aan: true, niets: null }, scope)).toEqual({
        vast: 42,
        aan: true,
        niets: null,
      });
    });

    it('laat verboden sleutels niet in het resultaat komen', () => {
      const resolved = resolveParameters(JSON.parse('{"__proto__": {"besmet": true}, "veilig": 1}') as never, scope);
      expect(resolved).toEqual({ veilig: 1 });
      expect(({} as Record<string, unknown>)['besmet']).toBeUndefined();
    });
  });
});
