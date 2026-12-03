const router = require('express').Router();
const auth = require('../util/auth');
const { buildReportFile } = require('../services/reportFileService');
// Rendering only: records are obtained through the existing permission-scoped APIs.
router.post('/', auth, async (req,res) => {
  try {
    const result=await buildReportFile(req.body);
    res.set('Cache-Control','no-store');
    res.set('Content-Type',result.mime);
    res.set('Content-Disposition',`attachment; filename="Bharat-report.${result.extension}"`);
    res.send(result.buffer);
  } catch(error) {res.status(400).json({success:false,message:error.message || 'Unable to generate report.'});}
});
module.exports=router;
