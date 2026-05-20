'use strict';

const Joi = require('joi');

/**
 * Factory tạo middleware validate request.body với Joi schema
 * Trả 400 + mô tả lỗi nếu không hợp lệ
 *
 * @param {Joi.Schema} schema
 */
function validateBody(schema) {
  return (req, res, next) => {
    const { error, value } = schema.validate(req.body, {
      abortEarly: false,    // Trả tất cả lỗi một lần
      stripUnknown: true,   // Bỏ các field không khai báo
    });
    if (error) {
      const messages = error.details.map((d) => d.message);
      return res.status(400).json({
        error: 'VALIDATION_ERROR',
        messages,
      });
    }
    req.body = value; // Dùng value đã được sanitize
    next();
  };
}

/**
 * Schemas dùng cho các endpoints
 */
const schemas = {
  createRoom: Joi.object({
    title: Joi.string().min(3).max(200).required().messages({
      'string.min': 'Tiêu đề phải có ít nhất 3 ký tự',
      'string.max': 'Tiêu đề tối đa 200 ký tự',
      'any.required': 'Tiêu đề là bắt buộc',
    }),
    description: Joi.string().max(500).optional().allow(''),
    host_name: Joi.string().min(1).max(50).required().messages({
      'any.required': 'Tên host là bắt buộc',
    }),
    options: Joi.array()
      .items(Joi.string().min(1).max(100))
      .min(2)
      .max(10)
      .required()
      .messages({
        'array.min': 'Cần ít nhất 2 lựa chọn',
        'array.max': 'Tối đa 10 lựa chọn',
        'any.required': 'Danh sách lựa chọn là bắt buộc',
      }),
    expires_minutes: Joi.number().integer().min(1).max(1440).optional().allow(null),
  }),

  joinRoom: Joi.object({
    nickname: Joi.string().min(1).max(50).required().messages({
      'any.required': 'Nickname là bắt buộc',
    }),
  }),
};

module.exports = { validateBody, schemas };
