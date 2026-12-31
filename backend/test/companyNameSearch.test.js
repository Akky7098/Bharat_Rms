const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCompanyNameSearchFilter } = require('../util/companyNameSearch');

test('company search matches punctuation and the reported spelling mistake within module scope', async () => {
  for (const moduleName of ['enquiry', 'dispatch']) {
    const scope = { isActive: true, salesPersonId: moduleName };
    const model = { async distinct(field, filter) {
      assert.equal(field, 'companyName');
      assert.equal(filter, scope);
      return ['R. K. Enterprises', 'Unrelated Steel'];
    } };
    const result = await buildCompanyNameSearchFilter({ model, searchValue: 'rk eterprise', scope });
    assert.deepEqual(result, { $in: ['R. K. Enterprises'] });
  }
});
