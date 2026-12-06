import ts from 'typescript'

export function sampleSelectionReplacesTarget(source, target) {
  const tree = ts.createSourceFile('App.tsx', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  if (tree.parseDiagnostics.length || !['SampleSpeed', 'SampleDamage'].includes(target)) return false
  const handlerName = `add${target}Target`
  const setterName = `set${target}Targets`
  const blankName = `blank${target}Target`
  const handlers = []
  const visit = node => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === handlerName) handlers.push(node)
    ts.forEachChild(node, visit)
  }
  visit(tree)
  if (handlers.length !== 1) return false
  const declaration = handlers[0]
  const handler = declaration.initializer
  if (!ts.isArrowFunction(handler) || !ts.isBlock(handler.body) || handler.parameters.length !== 1
    || !ts.isIdentifier(handler.parameters[0].name) || handler.parameters[0].name.text !== 'key'
    || handler.parameters[0].initializer || handler.parameters[0].dotDotDotToken) return false

  const statement = declaration.parent?.parent
  const scope = statement?.parent
  if (!ts.isVariableStatement(statement) || !ts.isBlock(scope) || !ts.isFunctionDeclaration(scope.parent)
    || !scope.statements.includes(statement)) return false
  const binding = scope.statements.slice(0, scope.statements.indexOf(statement)).flatMap(item =>
    ts.isVariableStatement(item) ? [...item.declarationList.declarations] : [])
    .filter(item => ts.isArrayBindingPattern(item.name)
      && item.name.elements.length === 2
      && ts.isBindingElement(item.name.elements[1])
      && ts.isIdentifier(item.name.elements[1].name) && item.name.elements[1].name.text === setterName
      && item.initializer && ts.isCallExpression(item.initializer)
      && ts.isPropertyAccessExpression(item.initializer.expression)
      && ts.isIdentifier(item.initializer.expression.expression)
      && item.initializer.expression.expression.text === 'React'
      && item.initializer.expression.name.text === 'useState')
  if (binding.length !== 1) return false

  let calls = 0
  let ambiguous = false
  const inspect = node => {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === setterName) calls++
    if (node !== declaration && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)
      && (node.name.text === setterName || node.name.text === 'key')) ambiguous = true
    if (ts.isParameter(node) && ts.isIdentifier(node.name)
      && (node.name.text === setterName || (node !== handler.parameters[0] && node.name.text === 'key'))) ambiguous = true
    if (ts.isBinaryExpression(node) && ts.isIdentifier(node.left)
      && (node.left.text === setterName || node.left.text === 'key')
      && node.operatorToken.kind >= ts.SyntaxKind.FirstAssignment
      && node.operatorToken.kind <= ts.SyntaxKind.LastAssignment) ambiguous = true
    if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node))
      && ts.isIdentifier(node.operand) && (node.operand.text === 'key' || node.operand.text === setterName)
      && (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)) ambiguous = true
    ts.forEachChild(node, inspect)
  }
  inspect(handler.body)
  if (ambiguous || calls !== 1) return false
  const setterStatements = handler.body.statements.filter(item => ts.isExpressionStatement(item)
    && ts.isCallExpression(item.expression) && ts.isIdentifier(item.expression.expression)
    && item.expression.expression.text === setterName)
  if (setterStatements.length !== 1) return false
  const callIndex = handler.body.statements.indexOf(setterStatements[0])
  if (handler.body.statements.slice(0, callIndex).some(item => ts.isReturnStatement(item) || ts.isThrowStatement(item)
    || ts.isIfStatement(item) || ts.isSwitchStatement(item) || ts.isTryStatement(item)
    || ts.isWhileStatement(item) || ts.isForStatement(item) || ts.isForOfStatement(item)
    || ts.isForInStatement(item) || ts.isDoStatement(item))) return false
  const call = setterStatements[0].expression
  if (call.arguments.length !== 1) return false
  const arg = call.arguments[0]
  if (!ts.isArrayLiteralExpression(arg) || arg.elements.length !== 1 || !ts.isObjectLiteralExpression(arg.elements[0])) return false

  let blank = false
  let selectedKey = false
  for (const prop of arg.elements[0].properties) {
    if (ts.isSpreadAssignment(prop)) {
      if (selectedKey || blank || !ts.isCallExpression(prop.expression)
        || !ts.isIdentifier(prop.expression.expression) || prop.expression.expression.text !== blankName
        || prop.expression.arguments.length !== 0) return false
      blank = true
    } else if (ts.isShorthandPropertyAssignment(prop) && prop.name.text === 'key') {
      if (selectedKey || !blank) return false
      selectedKey = true
    } else if (ts.isPropertyAssignment(prop)) {
      if (!ts.isIdentifier(prop.name) && !ts.isStringLiteral(prop.name)) return false
      if (prop.name.text === 'key') {
        if (selectedKey || !blank || !ts.isIdentifier(prop.initializer) || prop.initializer.text !== 'key') return false
        selectedKey = true
      }
    } else return false
  }
  return blank && selectedKey
}
