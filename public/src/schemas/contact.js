export const contactSchema = {
  type: 'object',
  title: 'Contact',
  properties: {
    kind: { type: 'string', const: 'contact', options: { hidden: true } },
    name: { type: 'string', title: 'Name' },
    org: { type: 'string', title: 'Organization' },
    title: { type: 'string', title: 'Job title' },
    emails: {
      type: 'array',
      title: 'Emails',
      items: {
        type: 'object',
        title: 'Email',
        properties: {
          type: { type: 'string', title: 'Type', enum: ['work', 'personal', 'other'] },
          value: { type: 'string', title: 'Email', format: 'email' },
        },
      },
    },
    phones: {
      type: 'array',
      title: 'Phones',
      items: {
        type: 'object',
        title: 'Phone',
        properties: {
          type: { type: 'string', title: 'Type', enum: ['mobile', 'work', 'home', 'other'] },
          value: { type: 'string', title: 'Number' },
        },
      },
    },
    address: { type: 'string', title: 'Address', format: 'textarea' },
    birthday: { type: 'string', title: 'Birthday' },
    notes: { type: 'string', title: 'Notes', format: 'textarea' },
    urls: {
      type: 'array',
      title: 'URLs',
      items: { type: 'string', format: 'url' },
    },
    socialProfiles: {
      type: 'array',
      title: 'Social profiles',
      items: {
        type: 'object',
        title: 'Profile',
        properties: {
          type: { type: 'string', title: 'Network', enum: ['linkedin', 'telegram', 'twitter', 'other'] },
          value: { type: 'string', title: 'Handle / URL' },
        },
      },
    },
    photo: { type: 'string', title: 'Photo URL' },
    lastContactDate: { type: 'string', title: 'Last contact' },
    nextFollowUp: { type: 'string', title: 'Next follow-up' },
  },
  required: ['name'],
};
